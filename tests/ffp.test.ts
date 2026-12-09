import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createAppServer, type AppServer } from '../server/app.ts'
import { costAttrs, caOf } from '../src/game/ca.ts'
import { createInitialGame } from '../src/game/state.ts'
import { ensureCards, equipCard } from '../src/game/cards.ts'
import { createWorldGame } from '../src/game/world.ts'
import { isMainAttr, mainAttrsFor } from '../src/game/scale.ts'
import {
  BOARD_WAGE_SLIDER_ROUNDS,
  adjustBoardBudgetSlider,
  boardEffectiveWageCap,
  boardSliderBounds,
  checkWageCapForRenewal,
  checkWageCapForSigning,
  chooseBoardAmbition,
  ensureBoard,
  evaluateAndRollBoardSeason,
  isBoardWageCapReplacedByFfp,
  requestExtraTransferBudget,
} from '../src/game/board.ts'
import { startChallenge, startLeagueMatch } from '../src/game/season.ts'
import { cancelListing, listPlayer, settleMarket } from '../src/game/market.ts'
import { createAIClub, seedAIClubs, equipAICards, applyAIFfpCardBudget } from '../src/game/ai-club.ts'
import { economyOf } from '../src/game/economy.ts'
import {
  FFP_COMPLIANCE_LOCK_ROUNDS,
  FFP_MAX_LOYAL_YOUTH_DISCOUNTS,
  FFP_MAX_REGISTERED,
  FFP_SAFETY_FLOOR,
  FFP_SOFT_CAP,
  FFP_START_SEASON,
  autoOptimizeFfpCards,
  breakYouthLoyalty,
  caPayroll,
  createInitialFfpState,
  ensureFfpState,
  evaluateClubFfp,
  executeFfpComplianceReset,
  ffpCardLockError,
  ffpClubContext,
  ffpTransferRestrictionError,
  isFfpHomegrownExempt,
  isLoyalHomegrown,
  payFfpTaxArrears,
  recordLeagueMatchCa,
  resolveFfpRegistration,
  resolveRegisteredIds,
  rollFfpForNextSeason,
  selectAIFfpCardPlan,
  setFfpRegistration,
  settleGameRoundFfp,
  settleRoundFfp,
} from '../src/game/ffp.ts'
import { YOUTH_WAGE } from '../src/game/youth.ts'
import type { Player, PlayerCard } from '../src/game/types.ts'

function pumpRosterCa(players: Player[], targetCa: number, count = 11): void {
  const ratio = Math.sqrt(Math.max(100, targetCa) / 1500)
  const mainVal = Math.min(2000, Math.round(1500 * ratio))
  const hiddenVal = targetCa > 1500
    ? Math.min(40, 20 + Math.round((targetCa - 1500) / 15))
    : Math.max(1, Math.round(20 * ratio))
  for (let i = 0; i < Math.min(count, players.length); i++) {
    const p = players[i]
    const gk = p.positions.GK > 0
    for (const key of costAttrs(gk)) {
      p.attrs[key] = isMainAttr(key, gk) ? mainVal : hiddenVal
      p.baseAttrs[key] = isMainAttr(key, gk) ? Math.min(1000, mainVal) : Math.min(14, hiddenVal)
    }
    p.contract = { clubId: 'player', wage: 20_000, expiresSeason: 7 }
  }
}

describe('S5 FFP 薪资帽与奢侈税机制', () => {
  it('S1–S4 及二级联赛全周期豁免，S5 才开始按 CA 阶梯计入 caPayroll', () => {
    expect(caPayroll(1100)).toBe(0)
    expect(caPayroll(1200)).toBe(0)
    expect(caPayroll(1350)).toBeGreaterThan(0)
    expect(caPayroll(1550)).toBeGreaterThan(caPayroll(1450))
    expect(caPayroll(1750)).toBeGreaterThan(caPayroll(1600) * 3)

    const s4 = createWorldGame(501)
    s4.season.index = 4
    s4.season.tier = 'champions'
    pumpRosterCa(s4.roster, 1500, 15)
    const e4 = evaluateClubFfp({ players: s4.roster, tier: 'champions', seasonIndex: 4, round: 10, clubId: 'player', lineup: s4.lineup })
    expect(e4.enforced).toBe(false)
    expect(e4.tierLevel).toBe(0)
    expect(settleGameRoundFfp(s4, 10)).toBeNull()

    const d2 = createWorldGame(502)
    d2.season.index = FFP_START_SEASON
    d2.season.tier = 'division2'
    pumpRosterCa(d2.roster, 1500, 15)
    expect(settleGameRoundFfp(d2, 10)).toBeNull()
  })

  it('25 人大名单注册窗口限制（开赛前与 R19–R20 冬窗）与联赛未注册上场拦截，友谊赛不受限', () => {
    const game = createInitialGame(503)
    game.season.index = FFP_START_SEASON
    game.season.tier = 'champions'
    if (game.world) game.world.seasonIndex = FFP_START_SEASON
    while (game.roster.length < 27) {
      const clone = structuredClone(game.roster.at(-1)!)
      clone.id = `extra-${game.roster.length}`
      game.roster.push(clone)
    }
    // 窗口关闭的第 10 轮不能改名单
    game.season.round = 10
    expect(setFfpRegistration(game, game.roster.slice(0, FFP_MAX_REGISTERED).map(p => p.id), 1000).ok).toBe(false)
    // 开赛前自由窗口 R1（首轮未开打）可自由注册，保留 18 人大名单 + 7 人（踢出第 26 人 unregisteredId）
    game.season.round = 1
    const matchIds = new Set([...game.lineup.starters.map(s => s.playerId), ...game.lineup.bench])
    const unregistered = game.roster.find(p => !matchIds.has(p.id))!
    const keepIds = game.roster.filter(p => p.id !== unregistered.id).slice(0, FFP_MAX_REGISTERED).map(p => p.id)
    expect(setFfpRegistration(game, keepIds, 2000).ok).toBe(true)
    // 若把未注册球员塞入首发大名单，正式联赛拦截、友谊赛不拦
    game.lineup.starters[0].playerId = unregistered.id
    const matchRes = startLeagueMatch(game, 3000)
    expect(matchRes.ok).toBe(false)
    expect(matchRes.error).toContain('FFP 25 人')
    // 友谊赛不被联赛 25 人 FFP 注册拦截
    const friendRes = startChallenge(game, game.aiTeams[0].id, 3000)
    expect(friendRes.ok).toBe(true)
  })

  it('忠臣青训至多 4 人享受 50% FFP 减免；外租/撤牌保留资格，永久转出即刻剥夺', () => {
    const game = createInitialGame(504)
    game.season.index = FFP_START_SEASON
    game.season.tier = 'champions'
    const clubKey = 'player'
    for (let i = 0; i < 6; i++) {
      const p = game.roster[i]
      pumpRosterCa([p], 1650)
      p.contract = { clubId: clubKey, wage: 10_000, expiresSeason: 7 }
      p.youthOrigin = { club: game.clubName, enrolledAt: 1, promotedAt: 1, transferAfter: 2, originClubId: clubKey, continuousClubLoyalty: true }
    }
    const eval1 = evaluateClubFfp({ players: game.roster, tier: 'champions', seasonIndex: 5, round: 6, clubId: clubKey, lineup: game.lineup })
    expect(eval1.loyalDiscountCount).toBe(FFP_MAX_LOYAL_YOUTH_DISCOUNTS)
    const discounted = eval1.players.filter(p => p.homegrownLoyaltyDiscount)
    const fifthLoyal = eval1.players.filter(p => p.loyalHomegrownEligible && !p.homegrownLoyaltyDiscount)
    expect(discounted).toHaveLength(4)
    expect(fifthLoyal.length).toBeGreaterThanOrEqual(2)
    expect(discounted[0].capHit).toBe(Math.round(discounted[0].rawCapHit * 0.5))
    expect(fifthLoyal[0].capHit).toBe(fifthLoyal[0].rawCapHit)

    // 撤牌保留忠臣资格，系统买断/解约/转出永久销毁
    const tested = game.roster[0]
    expect(isLoyalHomegrown(tested, clubKey)).toBe(true)
    game.season.round = 1
    economyOf(game).balance = 10_000_000
    expect(listPlayer(game, tested.id, 50_000).ok).toBe(true)
    expect(cancelListing(game, tested.id).ok).toBe(true)
    expect(isLoyalHomegrown(game.roster.find(p => p.id === tested.id)!, clubKey)).toBe(true)

    breakYouthLoyalty(tested)
    expect(isLoyalHomegrown(tested, clubKey)).toBe(false)
  })

  it('方案 B：在营临时征召与本队忠臣青训免占 25 人成年名额且仍计入 FFP（含旧档迁移与外购区分）', () => {
    const game = createInitialGame(514)
    game.season.index = FFP_START_SEASON
    game.season.tier = 'champions'
    if (game.world) game.world.seasonIndex = FFP_START_SEASON
    const clubKey = 'player'

    // 1) 构造 26 名成年非本队青训（其中第 26 名为外购 AI 青训，必须占成年名额）+ 3 名正式提拔忠臣青训 + 1 名在营临时征召 = 30 人上限
    while (game.roster.length < 26) {
      const clone = structuredClone(game.roster.at(-1)!)
      clone.id = `senior-${game.roster.length}`
      clone.name = `成年球员${game.roster.length}`
      delete clone.youthOrigin
      game.roster.push(clone)
    }
    const boughtYouth = game.roster[25]
    boughtYouth.youthOrigin = {
      club: 'AI 豪门',
      enrolledAt: 1,
      promotedAt: 1,
      transferAfter: 2,
      aiIntake: { clubId: 'ai_01', seasonIndex: 2, stars: 4 },
      continuousClubLoyalty: false,
    }
    expect(isFfpHomegrownExempt(boughtYouth, clubKey)).toBe(false)

    // 先保留 3 名本队正式提拔高卡忠臣 + 1 名临时征召（共 4 名本队免额青训 + 26 名成年 = 30 人）
    const promotedYouthIds: string[] = []
    for (let i = 0; i < 3; i++) {
      const y = structuredClone(game.roster[10])
      y.id = `hg-promoted-${i}`
      y.name = `自培忠臣${i}`
      pumpRosterCa([y], 1650)
      y.contract = { clubId: clubKey, wage: 10_000, expiresSeason: 7 }
      y.youthOrigin = { club: game.clubName, enrolledAt: 1, promotedAt: 1, transferAfter: 2, originClubId: clubKey, continuousClubLoyalty: true }
      game.roster.push(y)
      promotedYouthIds.push(y.id)
    }
    const trainee = structuredClone(game.roster[12])
    trainee.id = 'hg-trainee'
    trainee.name = '在营征召小将'
    trainee.contract = { clubId: clubKey, wage: YOUTH_WAGE, expiresSeason: 8 }
    trainee.youthOrigin = { club: game.clubName, enrolledAt: 1, transferAfter: 2, originClubId: clubKey, continuousClubLoyalty: true }
    delete trainee.youthOrigin.promotedAt
    game.roster.push(trainee)

    // 模拟升级前旧档曾在 registeredIds 中塞进了 22 名成年 + 3 名自培忠臣 = 25 个 ID（把第 25 名成年和外购 AI 青训挤到名单外）
    game.season.round = 1
    ensureFfpState(game, FFP_START_SEASON).registeredIds = [
      ...game.roster.slice(0, 22).map(p => p.id),
      ...promotedYouthIds,
    ]
    const split = resolveFfpRegistration(game.roster, game.ffp?.registeredIds, game.lineup, ffpClubContext(game))
    expect(split.seniorCount).toBe(26)
    expect(split.seniorIds).toHaveLength(25)
    expect(split.exemptIds).toEqual([...promotedYouthIds, trainee.id])
    // 释放 3 个被青训占掉的成年名额后，自动把原本可进前 25 的成年球员补齐到 25 人，仅第 26 名成年（按阵容/CA）未注册
    const unregisteredSeniors = game.roster.slice(0, 26).filter(p => !split.seniorIds.includes(p.id))
    expect(unregisteredSeniors).toHaveLength(1)

    // 评估 FFP：B 名单青训免占名额但仍按规则计入 FFP，3 名正式忠臣拿 5 折，临时征召不抢 5 折名额
    const evalRes = evaluateClubFfp({
      players: game.roster,
      tier: 'champions',
      seasonIndex: FFP_START_SEASON,
      round: 6,
      clubId: clubKey,
      ffp: game.ffp,
      lineup: game.lineup,
    })
    expect(evalRes.seniorRegisteredIds).toHaveLength(25)
    expect(evalRes.homegrownExemptIds).toHaveLength(4)
    expect(evalRes.loyalDiscountCount).toBe(3)
    const traineeRow = evalRes.players.find(p => p.playerId === trainee.id)!
    expect(traineeRow.registered).toBe(true)
    expect(traineeRow.homegrownExempt).toBe(true)
    expect(traineeRow.youthTrainee).toBe(true)
    expect(traineeRow.homegrownLoyaltyDiscount).toBe(false)
    expect(traineeRow.capHit).toBe(YOUTH_WAGE)
    const promotedRow = evalRes.players.find(p => p.playerId === promotedYouthIds[0])!
    expect(promotedRow.registered).toBe(true)
    expect(promotedRow.homegrownExempt).toBe(true)
    expect(promotedRow.homegrownLoyaltyDiscount).toBe(true)
    expect(promotedRow.capHit).toBe(Math.round(promotedRow.rawCapHit * 0.5))

    // 保存注册只选 25 名成年人（含外购 AI 青训亦可进入成年名单），临时征召与本队忠臣均可直接进首发踢正式联赛
    const selectedSeniors = game.roster.filter(p => p.id !== game.roster[24].id && !p.youthOrigin?.originClubId).slice(0, 24).concat([boughtYouth]).map(p => p.id)
    expect(setFfpRegistration(game, selectedSeniors, 2000).ok).toBe(true)
    expect(game.ffp!.registeredIds).toHaveLength(25)
    game.lineup.starters[0].playerId = trainee.id
    game.lineup.starters[1].playerId = promotedYouthIds[0]
    expect(startLeagueMatch(game, 3000)).toEqual(expect.objectContaining({ ok: true }))

    // 清除上一场测试用开局态，再把未注册的第 25 名成年人放进首发：正式联赛精准拦截
    delete game.activeMatch
    game.lineup.starters[2].playerId = game.roster[24].id
    const blocked = startLeagueMatch(game, 3000)
    expect(blocked.ok).toBe(false)
    expect(blocked.error).toContain('FFP 25 人')
  })

  it('方案 B 边界：成年人数 <= 25 时即使全队 > 25 人也全员自动注册；只注册部分成年空出名额也不会被反向补满', () => {
    const game = createInitialGame(515)
    game.season.index = FFP_START_SEASON
    game.season.tier = 'champions'
    if (game.world) game.world.seasonIndex = FFP_START_SEASON
    const clubKey = 'player'

    // 初始 25 名成年 + 5 名本队忠臣青训 = 30 人（成年 <= 25），R10 窗口关闭期间全员仍自动可上场
    for (let i = 0; i < 5; i++) {
      const y = structuredClone(game.roster[0])
      y.id = `b-list-${i}`
      y.name = `B名单新秀${i}`
      y.contract = { clubId: clubKey, wage: 4_000, expiresSeason: 7 }
      y.youthOrigin = { club: game.clubName, enrolledAt: 1, promotedAt: 1, transferAfter: 2, originClubId: clubKey, continuousClubLoyalty: true }
      game.roster.push(y)
    }
    game.season.round = 10
    const splitAuto = resolveFfpRegistration(game.roster, game.ffp?.registeredIds, game.lineup, ffpClubContext(game))
    expect(splitAuto.seniorCount).toBeLessThanOrEqual(FFP_MAX_REGISTERED)
    expect(splitAuto.eligibleIds).toHaveLength(game.roster.length)
    game.lineup.starters[0].playerId = 'b-list-4'
    expect(startLeagueMatch(game, 3000)).toEqual(expect.objectContaining({ ok: true }))
    delete game.activeMatch

    // 再把 2 名替补青训换成成年人（变成 27 成年 + 3 青训 = 30 人，成年 > 25）：在 R1 手动仅勾选 22 名成年人，保存后保持 22 名不强行补回 25 名
    game.roster = game.roster.filter(p => p.id !== 'b-list-0' && p.id !== 'b-list-1')
    for (let i = 0; i < 2; i++) {
      const s = structuredClone(game.roster[0])
      s.id = `adult-extra-${i}`
      delete s.youthOrigin
      game.roster.push(s)
    }
    game.season.round = 1
    const matchSeniorIds = [...game.lineup.starters.map(s => s.playerId), ...game.lineup.bench]
      .filter(id => !id.startsWith('b-list-'))
    const chosen22 = [...new Set([
      ...matchSeniorIds,
      ...game.roster.filter(p => !p.youthOrigin).map(p => p.id),
    ])].slice(0, 22)
    expect(setFfpRegistration(game, chosen22, 4000).ok).toBe(true)
    const afterManual = resolveFfpRegistration(game.roster, game.ffp?.registeredIds, game.lineup, ffpClubContext(game))
    expect(afterManual.seniorIds).toHaveLength(22)
    expect(afterManual.exemptIds).toHaveLength(3)
    expect(afterManual.eligibleIds).toHaveLength(25)
  })

  it('4 轮滑动峰值记忆防临战卸卡逃帽；紧急合规重置立清峰值并触发 6 轮换卡锁定', () => {
    const game = createInitialGame(505)
    game.season.index = FFP_START_SEASON
    game.season.tier = 'champions'
    ensureCards(game)
    const star = game.roster.find(p => p.positions.GK === 0)!
    const gk = star.positions.GK > 0
    for (const key of mainAttrsFor(gk)) star.attrs[key] = 900
    const highCa = caOf(star.attrs, gk)
    const ffp = ensureFfpState(game, FFP_START_SEASON)
    recordLeagueMatchCa(ffp, 5, [{
      side: 'home', playerId: star.id, sourceId: star.id, name: star.name,
      minutes: 90, goals: 0, assists: 0, shots: 0, shotsOnTarget: 0, keyPasses: 0, passes: 0, passesCompleted: 0, tackles: 0, interceptions: 0, saves: 0, yellow: false, red: false,
    } as any], game.roster, 'home')
    // 第 6 轮把球员属性降回白板，但前 4 轮峰值仍记忆在案
    for (const key of mainAttrsFor(gk)) star.attrs[key] = 220
    const evalPeak = evaluateClubFfp({ players: game.roster, tier: 'champions', seasonIndex: 5, round: 6, clubId: 'player', ffp: game.ffp, lineup: game.lineup })
    const entry = evalPeak.players.find(p => p.playerId === star.id)!
    expect(entry.rollingPeakCa).toBeCloseTo(highCa, 1)

    // 执行合规脱帽重置 -> 清除峰值并进入 6 轮锁卡
    const resetRes = executeFfpComplianceReset(game, [star.id])
    expect(resetRes.ok).toBe(true)
    expect(game.ffp!.complianceResetsUsed).toBe(1)
    expect(game.ffp!.cardCapLocks?.[star.id]?.untilRound).toBe(game.season.round + FFP_COMPLIANCE_LOCK_ROUNDS)

    // 换回高 CA 卡会被锁定拦截
    const megaCard: PlayerCard = {
      id: 'mega-card',
      playerId: star.id,
      playerName: star.name,
      serial: 1,
      version: 1,
      routeId: null,
      createdAt: 1,
      attrs: { ...star.attrs },
      positions: { ...star.positions },
      personality: star.personality,
      skills: [],
    }
    for (const key of mainAttrsFor(gk)) megaCard.attrs[key] = 900
    expect(ffpCardLockError(game, star.id, megaCard)).toContain('锁')
    game.cards = [megaCard]
    expect(equipCard(game, star.id, megaCard.id).ok).toBe(false)
  })

  it('5 档奢侈税、新政缓冲、安全垫与欠税罚分及补缴全流程', () => {
    const game = createInitialGame(506)
    game.season.index = FFP_START_SEASON
    game.season.tier = 'champions'
    if (game.world) game.world.seasonIndex = FFP_START_SEASON
    const economy = economyOf(game)
    economy.balance = FFP_SAFETY_FLOOR.champions + 20_000
    pumpRosterCa(game.roster, 1780, 18) // 远超冠联软帽进入 4 档熔断
    // R1–4 免税过渡，不扣分
    game.season.round = 2
    const r2 = settleGameRoundFfp(game, 2, { netIncome: 500_000 })!
    expect(r2.luxuryTax).toBe(0)
    expect(r2.pointsDeducted).toBe(0)

    // R12 全额课税（且用尽 2 轮预警或 4 档直通）：资金仅够安全垫之上一点点 -> 结欠 ffPTaxArrears 并触发转会禁令
    game.season.round = 12
    const r12 = settleGameRoundFfp(game, 12, { netIncome: 500_000 })!
    expect(r12.tierLevel).toBe(4)
    expect(r12.luxuryTax).toBeGreaterThan(0)
    expect(economy.balance).toBeGreaterThanOrEqual(FFP_SAFETY_FLOOR.champions)
    expect(economy.ffpTaxArrears).toBeGreaterThan(0)
    expect(ffpTransferRestrictionError(game)).toContain('欠税')

    // 余额不足时不能部分清缴，充够钱后可一键还清并解锁
    expect(payFfpTaxArrears(game).ok).toBe(false)
    economy.balance += economy.ffpTaxArrears! + 100_000
    expect(payFfpTaxArrears(game).ok).toBe(true)
    expect(economy.ffpTaxArrears).toBeUndefined()

    // 若赛季存在扣分与重度超帽，换季累加累犯与信任度惩罚
    const { next, boardTrustPenalty } = rollFfpForNextSeason({
      ...createInitialFfpState(5),
      violationPoints: 14,
      pointsDeducted: 3,
      heavyOverCapRounds: 20,
      maxTierThisSeason: 4,
    }, 6, false)
    expect(next.repeaterSeasons).toBe(1)
    expect(boardTrustPenalty).toBe(5)
  })

  it('自动压帽配卡不销毁玩家库存卡；AI FFP 预算选卡保持 aiClubs.cards 完好且严格压帽', () => {
    const game = createInitialGame(507)
    game.season.index = FFP_START_SEASON
    game.season.tier = 'champions'
    ensureCards(game)
    pumpRosterCa(game.roster, 1750, 15)
    for (let i = 0; i < 15; i++) {
      const p = game.roster[i]
      const lowAttrs = { ...p.attrs }
      const gk = p.positions.GK > 0
      for (const key of costAttrs(gk)) lowAttrs[key] = isMainAttr(key, gk) ? 1200 : 12
      game.cards!.push({
        id: `low-${p.id}`,
        playerId: p.id,
        playerName: p.name,
        serial: 1,
        version: 1,
        routeId: null,
        createdAt: 1,
        attrs: lowAttrs,
        positions: { ...p.positions },
        personality: p.personality,
        skills: [],
      })
    }
    const cardsBefore = game.cards!.length
    const opt = autoOptimizeFfpCards(game, FFP_SOFT_CAP.champions)
    expect(opt.ok).toBe(true)
    expect(opt.changed).toBeGreaterThan(0)
    expect(opt.totalAfter).toBeLessThan(opt.totalBefore)
    expect(game.cards!.length).toBe(cardsBefore)

    // AI 俱乐部预算配卡
    const aiTeam = structuredClone(game.aiTeams[0])
    aiTeam.tier = 'division1'
    const aiState = createAIClub({ id: aiTeam.id, tier: 'division1' }, 507)
    aiState.economy.balance = 5_000_000
    for (let i = 0; i < 15; i++) {
      const p = aiTeam.players[i]
      const gk = p.positions.GK > 0
      const attrs = { ...p.attrs }
      for (const key of costAttrs(gk)) attrs[key] = isMainAttr(key, gk) ? 1900 : 30
      p.contract = { clubId: aiTeam.id, wage: 20_000, expiresSeason: 7 }
      aiState.cards[p.id] = { rating: caOf(attrs, gk), attrs, skills: [...p.skills] }
    }
    equipAICards(aiState, aiTeam.players, aiTeam.id)
    const aiCardsBefore = Object.keys(aiState.cards).length
    applyAIFfpCardBudget(aiState, { id: aiTeam.id, tier: 'division1' }, aiTeam, FFP_START_SEASON, 12)
    const aiEval = evaluateClubFfp({ players: aiTeam.players, tier: 'division1', seasonIndex: FFP_START_SEASON, round: 12, clubId: aiTeam.id, isAI: true, lineup: aiTeam.lineup })
    expect(FFP_SOFT_CAP.division1).toBe(350_000)
    expect(aiEval.totalCapHit).toBeLessThanOrEqual(FFP_SOFT_CAP.division1)
    expect(Object.keys(aiState.cards).length).toBe(aiCardsBefore)

    // 甲级分档：350k / 455k / 595k（100% / 130% / 170%）
    const d1TierCheck = createInitialGame(513)
    d1TierCheck.season.index = FFP_START_SEASON
    d1TierCheck.season.tier = 'division1'
    for (const p of d1TierCheck.roster) {
      for (const k of costAttrs(p.positions.GK > 0)) p.attrs[k] = isMainAttr(k, p.positions.GK > 0) ? 800 : 10
      p.contract = { clubId: 'player', wage: 0, expiresSeason: 7 }
    }
    d1TierCheck.roster[0].contract!.wage = 400_000
    expect(evaluateClubFfp({ players: d1TierCheck.roster, tier: 'division1', seasonIndex: 5, round: 12, clubId: 'player', lineup: d1TierCheck.lineup }).tierLevel).toBe(1)
    d1TierCheck.roster[0].contract!.wage = 500_000
    expect(evaluateClubFfp({ players: d1TierCheck.roster, tier: 'division1', seasonIndex: 5, round: 12, clubId: 'player', lineup: d1TierCheck.lineup }).tierLevel).toBe(2)
    d1TierCheck.roster[0].contract!.wage = 650_000
    expect(evaluateClubFfp({ players: d1TierCheck.roster, tier: 'division1', seasonIndex: 5, round: 12, clubId: 'player', lineup: d1TierCheck.lineup }).tierLevel).toBe(3)
  })

  it('董事会赛季 1 次额外转会预算需信任度 ≥ 70 且无欠税，支持线上 HTTP 接口及防篡改', async () => {
    const game = createInitialGame(508)
    game.season.index = 2
    evaluateAndRollBoardSeason(game, { seasonIndex: 1, tier: 'champions', finish: 5, totalTeams: 20, clubIds: [] })
    economyOf(game).balance = 10_000_000
    game.board!.confidence = 50
    expect(requestExtraTransferBudget(game).ok).toBe(false)
    game.board!.confidence = 75
    economyOf(game).ffpTaxArrears = 10_000
    expect(requestExtraTransferBudget(game).ok).toBe(false)
    delete economyOf(game).ffpTaxArrears
    const granted = requestExtraTransferBudget(game)
    expect(granted.ok).toBe(true)
    expect(granted.added).toBeGreaterThan(0)
    expect(requestExtraTransferBudget(game).ok).toBe(false)

    // 服务器防篡改与 HTTP 接口校验
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-ffp-srv-'))
    let srv: AppServer | undefined
    try {
      srv = createAppServer({ dataDir: dir, staticDir: path.resolve('dist'), tickMs: 0 })
      await new Promise<void>(r => srv!.server.listen(0, '127.0.0.1', r))
      const base = `http://127.0.0.1:${(srv.server.address() as AddressInfo).port}`
      const reg = await (await fetch(`${base}/api/register`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'ffp_coach', password: 'password123' }),
      })).json() as { token: string; game: any; revision: number }
      const headers = { Authorization: `Bearer ${reg.token}`, 'Content-Type': 'application/json' }
      const autoRes = await fetch(`${base}/api/ffp/auto-cards`, { method: 'POST', headers, body: '{}' })
      expect(autoRes.status).toBe(200)
      const registeredIds = resolveRegisteredIds(reg.game.roster, reg.game.ffp?.registeredIds, reg.game.lineup)
      const regRes = await fetch(`${base}/api/ffp/registration`, {
        method: 'POST', headers, body: JSON.stringify({ registeredIds }),
      })
      expect(regRes.status).toBe(200)
      const regBody = await regRes.json() as { game: any; revision: number }
      const forged = structuredClone(regBody.game ?? reg.game)
      forged.ffp = { seasonIndex: 5, violationPoints: 0, pointsDeducted: 0, consecutiveArrearsRounds: 0, heavyOverCapRounds: 0, graceRoundsUsed: 0, graceClosed: false, complianceResetsUsed: 99, repeaterSeasons: 0, maxTierThisSeason: 0, history: [] }
      const putRes = await fetch(`${base}/api/game`, { method: 'PUT', headers, body: JSON.stringify({ game: forged, baseRevision: regBody.revision }) })
      expect(putRes.status).toBe(200)
      const fetched = await (await fetch(`${base}/api/game`, { headers })).json() as { game: any }
      expect(fetched.game.ffp?.complianceResetsUsed ?? 0).not.toBe(99)
    } finally {
      srv?.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('方案 A：S5 起冠联与甲级薪资帽统一归口 FFP，取消旧董事会硬工资帽拦截与 38:1 滑块；S4 与乙级照常保留', () => {
    // 1) S5 冠联：旧董事会工资帽退场，允许超旧 24 万帽续约/签人，停用滑块，保留档位切换与追加预算
    const s5Champ = createInitialGame(509)
    s5Champ.season.index = FFP_START_SEASON
    s5Champ.season.tier = 'champions'
    if (s5Champ.world) s5Champ.world.seasonIndex = FFP_START_SEASON
    evaluateAndRollBoardSeason(s5Champ, { seasonIndex: FFP_START_SEASON - 1, tier: 'champions', finish: 3, totalTeams: 20, clubIds: [] })
    expect(isBoardWageCapReplacedByFfp(s5Champ)).toBe(true)
    expect(boardEffectiveWageCap(s5Champ)).toBeNull()
    expect(boardSliderBounds(s5Champ)).toBeNull()
    expect(adjustBoardBudgetSlider(s5Champ, 1000 * BOARD_WAGE_SLIDER_ROUNDS).ok).toBe(false)

    // 即使全队合同周薪已超过旧董事会 24 万基础帽，也不再被旧帽硬拦截
    for (const p of s5Champ.roster) {
      p.contract = { clubId: 'player', wage: 20_000, expiresSeason: FFP_START_SEASON + 2 }
    }
    const target = s5Champ.roster[0]
    expect(checkWageCapForRenewal(s5Champ, target.id, 40_000).ok).toBe(true)
    expect(checkWageCapForSigning(s5Champ, target).ok).toBe(true)
    // 开季切换下调档位不被旧工资帽拦住
    expect(chooseBoardAmbition(s5Champ, 'safe', { scope: 'current' }).ok).toBe(true)

    // 2) S5 甲级同样统一归口 FFP
    const s5D1 = createInitialGame(510)
    s5D1.season.index = FFP_START_SEASON
    s5D1.season.tier = 'division1'
    if (s5D1.world) s5D1.world.seasonIndex = FFP_START_SEASON
    evaluateAndRollBoardSeason(s5D1, { seasonIndex: FFP_START_SEASON - 1, tier: 'division1', finish: 4, totalTeams: 20, clubIds: [] })
    expect(isBoardWageCapReplacedByFfp(s5D1)).toBe(true)
    expect(boardEffectiveWageCap(s5D1)).toBeNull()
    expect(adjustBoardBudgetSlider(s5D1, -100 * BOARD_WAGE_SLIDER_ROUNDS).ok).toBe(false)

    // 3) S5 乙级与 S4 冠联仍保留旧董事会有效工资帽与滑块
    const s5D2 = createInitialGame(511)
    s5D2.season.index = FFP_START_SEASON
    s5D2.season.tier = 'division2'
    if (s5D2.world) s5D2.world.seasonIndex = FFP_START_SEASON
    evaluateAndRollBoardSeason(s5D2, { seasonIndex: FFP_START_SEASON - 1, tier: 'division2', finish: 6, totalTeams: 20, clubIds: [] })
    expect(isBoardWageCapReplacedByFfp(s5D2)).toBe(false)
    expect(boardEffectiveWageCap(s5D2)).toBeGreaterThan(0)
    expect(boardSliderBounds(s5D2)).not.toBeNull()

    const s4Champ = createInitialGame(512)
    s4Champ.season.index = 4
    s4Champ.season.tier = 'champions'
    if (s4Champ.world) s4Champ.world.seasonIndex = 4
    evaluateAndRollBoardSeason(s4Champ, { seasonIndex: 3, tier: 'champions', finish: 3, totalTeams: 20, clubIds: [] })
    expect(isBoardWageCapReplacedByFfp(s4Champ)).toBe(false)
    expect(boardEffectiveWageCap(s4Champ)).toBeGreaterThan(0)
    expect(boardSliderBounds(s4Champ)).not.toBeNull()
  })
})
