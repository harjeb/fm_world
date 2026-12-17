import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createAppServer, type AppServer } from '../server/app.ts'
import { costAttrs, caOf } from '../src/game/ca.ts'
import { createInitialGame } from '../src/game/state.ts'
import { ensureCards, equipCard, untrainedPlayer } from '../src/game/cards.ts'
import { createWorldGame } from '../src/game/world.ts'
import { isMainAttr, mainAttrsFor } from '../src/game/scale.ts'
import { SHOP_BREAKTHROUGH_BOOK_ATTRS, SHOP_BREAKTHROUGH_BOOK_SEASON_CAP } from '../src/game/shop.ts'
import { evaluateAICoachTactics, executeAICoachSubs } from '../src/game/ai-tactics.ts'
import { buildMatchTeam } from '../src/game/match/team.ts'
import { teamInputFromAI } from '../src/game/match/setup.ts'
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
import { createAIClub, seedAIClubs, equipAICards, applyAIFfpCardBudget, reconcileAIFfpCardBudgets, advanceAIClub, evaluateAICeilingGoal, reconcileAIClubCeilingBreak, AI_PAID_TRAINING_CONFIG, AI_TITLE_PUSH_BREAKTHROUGH_CONFIG, AI_TITLE_PUSH_BOOK_CONFIG } from '../src/game/ai-club.ts'
import { economyOf, projectedRoundIncome } from '../src/game/economy.ts'
import { rosterWageBill } from '../src/game/wages.ts'
import { consumeFfpTransferExemption, creditFfpRecycledCap, aiFfpAllowsSigning, aiFfpBudgetCap, aiSeasonTargetCapFromBalance, isAITitlePushSeason, FFP_RECYCLED_CAP_RATE, previewGameFfp, previewStrongestSquadFfp } from '../src/game/ffp.ts'
import { AI_POACH_BID_WAR_MAX_MULTIPLIER, DEFAULT_AI_POACH_MAX_MOVES } from '../src/game/transfers.ts'
import {
  FFP_CHAMPIONS_TIER1_MAX,
  AI_FFP_SOFT_TRIM_CA,
  AI_FFP_ZERO_PAYROLL_CA,
  FFP_CHAMPIONS_TIER2_MAX,
  FFP_CHAMPIONS_TIER3_MAX,
  FFP_COMPLIANCE_LOCK_ROUNDS,
  FFP_FREE_REG_MAX_ROUND,
  FFP_WINTER_REG_START_ROUND,
  FFP_WINTER_REG_MAX_ROUND,
  FFP_MAX_LOYAL_YOUTH_DISCOUNTS,
  FFP_MAX_REGISTERED,
  FFP_SAFETY_FLOOR,
  FFP_SOFT_CAP,
  FFP_MAX_REPEATER_SEASONS,
  FFP_REPEATER_RESET_COMPLIANT_ROUNDS,
  FFP_START_SEASON,
  FFP_U20_EXEMPT_MAX_AGE,
  autoOptimizeFfpCards,
  breakYouthLoyalty,
  caPayroll,
  createInitialFfpState,
  ensureFfpState,
  evaluateClubFfp,
  executeFfpComplianceReset,
  ffpCardLockError,
  ffpClubContext,
  ffpOverviewAlert,
  ffpRepeaterCurve,
  ffpTransferRestrictionError,
  isFfpHomegrownExempt,
  isFfpSlotExempt,
  isFfpU20Exempt,
  isLoyalHomegrown,
  payFfpTaxArrears,
  recordLeagueMatchCa,
  registrationAdjustmentWindow,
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
  it('S1–S4 及二级联赛全周期豁免，S5 才开始按 CA 阶梯计入 caPayroll（门将按对等经济 CA 换算）', () => {
    expect(caPayroll(1100)).toBe(0)
    expect(caPayroll(1200)).toBe(0)
    expect(caPayroll(1350)).toBeGreaterThan(0)
    expect(caPayroll(1550)).toBeGreaterThan(caPayroll(1450))
    expect(caPayroll(1750)).toBeGreaterThan(caPayroll(1600) * 3)
    // 门将按 170 基准 1.35× 换算对等经济 CA：未满练 750 CA 仍为 0，1200 CA 成品门将对等 ~1560 正常计入 FFP
    expect(caPayroll(750, true)).toBe(0)
    expect(caPayroll(1200, true)).toBeGreaterThan(8_000)
    expect(caPayroll(1250, true)).toBeGreaterThan(20_000)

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
    if (d2.world) d2.world.seasonIndex = FFP_START_SEASON
    pumpRosterCa(d2.roster, 1600, 12)
    const eD2 = evaluateClubFfp({ players: d2.roster, tier: 'division2', seasonIndex: FFP_START_SEASON, round: 11, clubId: 'player', lineup: d2.lineup })
    expect(eD2.enforced).toBe(true)
    expect(eD2.capLimit).toBe(FFP_SOFT_CAP.division2)
    expect(eD2.tierLevel).toBeGreaterThanOrEqual(1)
    expect(eD2.violationPointsAdded).toBe(0)
    expect(eD2.transferBanned).toBe(false)
    const d2Entry = settleGameRoundFfp(d2, 11)
    expect(d2Entry).not.toBeNull()
    expect(d2Entry!.pointsDeducted).toBe(0)
    expect(economyOf(d2).balance).toBeGreaterThanOrEqual(FFP_SAFETY_FLOOR.division2)
  })

  it('25 人大名单注册窗口限制（开季第 1–6 轮自由调整、第 6 轮后锁定与 R19–R20 冬窗）与联赛未注册上场拦截，友谊赛不受限', () => {
    const game = createInitialGame(503)
    game.season.index = FFP_START_SEASON
    game.season.tier = 'champions'
    if (game.world) game.world.seasonIndex = FFP_START_SEASON
    for (const p of game.roster) p.age = 24
    while (game.roster.length < 27) {
      const clone = structuredClone(game.roster.at(-1)!)
      clone.id = `extra-${game.roster.length}`
      clone.age = 24
      game.roster.push(clone)
    }
    const matchIds = new Set([...game.lineup.starters.map(s => s.playerId), ...game.lineup.bench])
    const unregistered = game.roster.find(p => !matchIds.has(p.id))!
    const keepIds = game.roster.filter(p => p.id !== unregistered.id).slice(0, FFP_MAX_REGISTERED).map(p => p.id)

    // 第 1–6 轮（即便 R1–R5 已开打，只要 R6 未结算）均可自由调整 25 人注册名单
    game.season.round = FFP_FREE_REG_MAX_ROUND
    for (const f of game.season.fixtures) if (f.round <= 5) f.played = true
    expect(registrationAdjustmentWindow(game).freeWindow).toBe(true)
    expect(setFfpRegistration(game, keepIds, 2000).ok).toBe(true)

    // 第 6 轮后（进入第 7 轮或 R6 已结算）锁定，常规轮次不能随意换下健康已注册球员
    game.season.round = 7
    expect(registrationAdjustmentWindow(game).freeWindow).toBe(false)
    const swapOutHealthy = game.roster.filter(p => p.id !== keepIds[keepIds.length - 1]).slice(0, FFP_MAX_REGISTERED).map(p => p.id)
    expect(setFfpRegistration(game, swapOutHealthy, 2500).ok).toBe(false)

    // 半程冬窗第 19–24 轮（共 6 轮）重新开放自由调整，第 24 轮结束后（第 25 轮）再次锁定
    game.season.round = FFP_WINTER_REG_START_ROUND
    expect(registrationAdjustmentWindow(game).freeWindow).toBe(true)
    game.season.round = FFP_WINTER_REG_MAX_ROUND
    for (const f of game.season.fixtures) if (f.round <= FFP_WINTER_REG_MAX_ROUND - 1) f.played = true
    expect(registrationAdjustmentWindow(game).freeWindow).toBe(true)
    expect(setFfpRegistration(game, swapOutHealthy, 2600).ok).toBe(true)
    // 换回 keepIds 并在 R24 结束后进入 R25 锁定
    expect(setFfpRegistration(game, keepIds, 2700).ok).toBe(true)
    for (const f of game.season.fixtures) if (f.round === FFP_WINTER_REG_MAX_ROUND) f.played = true
    game.season.round = FFP_WINTER_REG_MAX_ROUND + 1
    expect(registrationAdjustmentWindow(game).freeWindow).toBe(false)
    expect(setFfpRegistration(game, swapOutHealthy, 2800).ok).toBe(false)

    // 若把未注册球员塞入首发大名单，正式联赛拦截、友谊赛不拦
    game.season.round = 1
    for (const f of game.season.fixtures) f.played = false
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

    // 1) 构造 26 名成年（21+ 岁）非本队青训（其中第 26 名为 22 岁外购 AI 青训，必须占成年名额）+ 3 名正式提拔忠臣青训 + 1 名在营临时征召 = 30 人上限
    for (const p of game.roster) p.age = 24
    while (game.roster.length < 26) {
      const clone = structuredClone(game.roster.at(-1)!)
      clone.id = `senior-${game.roster.length}`
      clone.name = `成年球员${game.roster.length}`
      clone.age = 24
      delete clone.youthOrigin
      game.roster.push(clone)
    }
    const boughtYouth = game.roster[25]
    boughtYouth.age = 22
    boughtYouth.youthOrigin = {
      club: 'AI 豪门',
      enrolledAt: 1,
      promotedAt: 1,
      transferAfter: 2,
      aiIntake: { clubId: 'ai_01', seasonIndex: 2, stars: 4 },
      continuousClubLoyalty: false,
    }
    expect(isFfpHomegrownExempt(boughtYouth, clubKey)).toBe(false)
    expect(isFfpSlotExempt(boughtYouth, clubKey)).toBe(false)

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
    const match18Ids = new Set([...game.lineup.starters.map(s => s.playerId), ...game.lineup.bench])
    const droppedSenior = game.roster.find(p => !match18Ids.has(p.id) && p.id !== boughtYouth.id && !p.youthOrigin?.originClubId)!
    const selectedSeniors = game.roster.filter(p => p.id !== droppedSenior.id && !p.youthOrigin?.originClubId).slice(0, 24).concat([boughtYouth]).map(p => p.id)
    expect(setFfpRegistration(game, selectedSeniors, 2000).ok).toBe(true)
    expect(game.ffp!.registeredIds).toHaveLength(25)
    game.lineup.starters[0].playerId = trainee.id
    game.lineup.starters[1].playerId = promotedYouthIds[0]
    expect(startLeagueMatch(game, 3000)).toEqual(expect.objectContaining({ ok: true }))

    // 清除上一场测试用开局态，再把未注册的第 25 名成年人放进首发：正式联赛精准拦截
    delete game.activeMatch
    game.lineup.starters[2].playerId = droppedSenior.id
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

    // 初始 25 名成年（21+ 岁）+ 5 名本队忠臣青训 = 30 人（成年 <= 25），R10 窗口关闭期间全员仍自动可上场
    for (const p of game.roster) p.age = 24
    for (let i = 0; i < 5; i++) {
      const y = structuredClone(game.roster[0])
      y.id = `b-list-${i}`
      y.name = `B名单新秀${i}`
      y.age = 19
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

    // 再把 2 名替补青训换成 24 岁成年人（变成 27 成年 + 3 青训 = 30 人，成年 > 25）：在 R1 手动仅勾选 22 名成年人，保存后保持 22 名不强行补回 25 名
    game.roster = game.roster.filter(p => p.id !== 'b-list-0' && p.id !== 'b-list-1')
    for (let i = 0; i < 2; i++) {
      const s = structuredClone(game.roster[0])
      s.id = `adult-extra-${i}`
      s.age = 24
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

  it('U20（20 岁及以下）外购年轻球员同样免占 25 人成年名额，但仍计入 FFP 计帽且不享本队忠臣 50% 减免', () => {
    const game = createInitialGame(516)
    game.season.index = FFP_START_SEASON
    game.season.tier = 'champions'
    if (game.world) game.world.seasonIndex = FFP_START_SEASON
    const clubKey = 'player'
    for (const p of game.roster) p.age = 25
    // 增加 4 名外购 U20（18–20 岁，无本队 youthOrigin）+ 1 名 21 岁外购 = 30 人（26 名成年 + 4 名 U20）
    for (let i = 0; i < 4; i++) {
      const u = structuredClone(game.roster[2])
      u.id = `u20-star-${i}`
      u.name = `U20新星${i}`
      u.age = FFP_U20_EXEMPT_MAX_AGE - (i % 3)
      delete u.youthOrigin
      pumpRosterCa([u], 1620)
      u.contract = { clubId: clubKey, wage: 10_000, expiresSeason: 8 }
      game.roster.push(u)
    }
    const age21 = structuredClone(game.roster[3])
    age21.id = 'adult-21'
    age21.name = '21岁成年援'
    age21.age = 21
    delete age21.youthOrigin
    game.roster.push(age21)

    expect(isFfpU20Exempt(game.roster.find(p => p.id === 'u20-star-0')!)).toBe(true)
    expect(isFfpU20Exempt(age21)).toBe(false)

    const split = resolveFfpRegistration(game.roster, undefined, game.lineup, ffpClubContext(game))
    expect(split.seniorCount).toBe(26)
    expect(split.seniorIds).toHaveLength(25)
    expect(split.exemptIds).toEqual(['u20-star-0', 'u20-star-1', 'u20-star-2', 'u20-star-3'])

    const evalRes = evaluateClubFfp({
      players: game.roster,
      tier: 'champions',
      seasonIndex: FFP_START_SEASON,
      round: 5,
      clubId: clubKey,
      lineup: game.lineup,
    })
    const u20Row = evalRes.players.find(p => p.playerId === 'u20-star-0')!
    expect(u20Row.registered).toBe(true)
    expect(u20Row.homegrownExempt).toBe(true)
    expect(u20Row.u20Exempt).toBe(true)
    expect(u20Row.homegrownLoyaltyDiscount).toBe(false)
    expect(u20Row.capHit).toBe(u20Row.rawCapHit)
    expect(u20Row.capHit).toBeGreaterThan(10_000)

    // U20 免额球员可直接进首发踢正式联赛
    game.lineup.starters[0].playerId = 'u20-star-0'
    expect(startLeagueMatch(game, 3000)).toEqual(expect.objectContaining({ ok: true }))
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
    pumpRosterCa(game.roster, 1820, 18) // 远超冠联 4 档熔断线（2,400,000）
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

    // 若赛季存在扣分与重度超帽，换季累加累犯与信任度惩罚，且写入 pendingBoardTrustPenalty 供董事会考核消费
    const { next, boardTrustPenalty } = rollFfpForNextSeason({
      ...createInitialFfpState(5),
      violationPoints: 14,
      pointsDeducted: 3,
      heavyOverCapRounds: 20,
      maxTierThisSeason: 4,
    }, 6, false)
    expect(next.repeaterSeasons).toBe(1)
    expect(boardTrustPenalty).toBe(5)
    expect(next.pendingBoardTrustPenalty).toEqual({ seasonIndex: 5, amount: 5 })

    // 联机/单机换季先执行 rollFfpForNextSeason 再执行 evaluateAndRollBoardSeason 时，-5 信任度惩罚准确落地且幂等不重复扣除
    const rolledBoardGame = createInitialGame(5061)
    rolledBoardGame.season.index = 5
    rolledBoardGame.season.tier = 'champions'
    if (rolledBoardGame.world) rolledBoardGame.world.seasonIndex = 5
    evaluateAndRollBoardSeason(rolledBoardGame, { seasonIndex: 4, tier: 'champions', finish: 5, totalTeams: 20, clubIds: [] })
    rolledBoardGame.board!.confidence = 80
    rolledBoardGame.ffp = {
      ...createInitialFfpState(5),
      heavyOverCapRounds: 20,
      maxTierThisSeason: 2,
    }
    const rolledFfp = rollFfpForNextSeason(rolledBoardGame.ffp, 6, false)
    rolledBoardGame.ffp = rolledFfp.next
    rolledBoardGame.season.index = 6
    if (rolledBoardGame.world) rolledBoardGame.world.seasonIndex = 6
    const boardOutcome = evaluateAndRollBoardSeason(rolledBoardGame, { seasonIndex: 5, tier: 'champions', finish: 1, totalTeams: 20, clubIds: [] })
    // 夺冠评 S (+14 -> 94)，再扣 FFP 长期重度超帽 -5 -> 89
    expect(boardOutcome.evaluation?.grade).toBe('S')
    expect(boardOutcome.evaluation?.confidenceAfter).toBe(89)
    expect(boardOutcome.evaluation?.summary).toContain('FFP 长期重度超帽信任度 -5')
    expect(rolledBoardGame.board!.confidence).toBe(89)
    expect(rolledBoardGame.ffpTrustPenaltyAppliedSeason).toBe(5)
    expect(rolledBoardGame.ffp.pendingBoardTrustPenalty).toBeUndefined()
  })

  it('FFP 连年超帽累犯曲线：2 档长期超帽逐季升档、收入扣成与信任度惩罚递增，降回 0 档满 30 轮清零', () => {
    expect(ffpRepeaterCurve('champions', 0)).toEqual({ taxMultiplier: 1, extraRevCut: 0 })
    expect(ffpRepeaterCurve('champions', 1)).toEqual({ taxMultiplier: 1.35, extraRevCut: 0.1 })
    expect(ffpRepeaterCurve('champions', 2)).toEqual({ taxMultiplier: 1.85, extraRevCut: 0.2 })
    expect(ffpRepeaterCurve('champions', 3)).toEqual({ taxMultiplier: 2.5, extraRevCut: 0.3 })
    expect(ffpRepeaterCurve('division1', 2)).toEqual({ taxMultiplier: 1.6, extraRevCut: 0.1 })
    expect(ffpRepeaterCurve('division2', 3)).toEqual({ taxMultiplier: 2.0, extraRevCut: 0.15 })

    // 冠联 2 档阵容：随 repeaterSeasons 0 -> 1 -> 2 -> 3，奢侈税倍率与收入扣成同步递增
    const g = createWorldGame(5062)
    g.season.index = 6
    g.season.tier = 'champions'
    pumpRosterCa(g.roster.filter(p => p.positions.GK === 0), 1700, 15)
    const e0 = evaluateClubFfp({ players: g.roster, tier: 'champions', seasonIndex: 6, round: 15, clubId: 'player', lineup: g.lineup, ffp: createInitialFfpState(6, 0) })
    const e1 = evaluateClubFfp({ players: g.roster, tier: 'champions', seasonIndex: 6, round: 15, clubId: 'player', lineup: g.lineup, ffp: createInitialFfpState(6, 1) })
    const e2 = evaluateClubFfp({ players: g.roster, tier: 'champions', seasonIndex: 6, round: 15, clubId: 'player', lineup: g.lineup, ffp: createInitialFfpState(6, 2) })
    const e3 = evaluateClubFfp({ players: g.roster, tier: 'champions', seasonIndex: 6, round: 15, clubId: 'player', lineup: g.lineup, ffp: createInitialFfpState(6, 3) })
    expect(e0.tierLevel).toBe(2)
    expect(e1.luxuryTax).toBe(Math.round(e0.baseLuxuryTax * 1.35))
    expect(e2.luxuryTax).toBe(Math.round(e0.baseLuxuryTax * 1.85))
    expect(e3.luxuryTax).toBe(Math.round(e0.baseLuxuryTax * 2.5))
    expect(e0.revCutRate).toBe(0.35)
    expect(e1.revCutRate).toBe(0.45)
    expect(e2.revCutRate).toBe(0.55)
    expect(e3.revCutRate).toBe(0.65)

    // 背负 2 层累犯但本轮降回 0 档合规：免奢侈税且免收入扣成
    const lean = createWorldGame(5063)
    lean.season.index = 6
    lean.season.tier = 'champions'
    const rested = evaluateClubFfp({ players: lean.roster, tier: 'champions', seasonIndex: 6, round: 15, clubId: 'player', lineup: lean.lineup, ffp: createInitialFfpState(6, 2) })
    expect(rested.tierLevel).toBe(0)
    expect(rested.luxuryTax).toBe(0)
    expect(rested.revCutRate).toBe(0)

    // 2 档无扣分但长期超帽 (>=19 轮) 连续 3 季：repeater 1 -> 2 -> 3，信任度惩罚 5 -> 8 -> 12
    const r1 = rollFfpForNextSeason({ ...createInitialFfpState(5, 0), heavyOverCapRounds: 20, maxTierThisSeason: 2 }, 6, false)
    expect(r1.next.repeaterSeasons).toBe(1)
    expect(r1.boardTrustPenalty).toBe(5)
    const r2 = rollFfpForNextSeason({ ...r1.next, heavyOverCapRounds: 22, maxTierThisSeason: 2 }, 7, false)
    expect(r2.next.repeaterSeasons).toBe(2)
    expect(r2.boardTrustPenalty).toBe(8)
    const r3 = rollFfpForNextSeason({ ...r2.next, heavyOverCapRounds: 25, maxTierThisSeason: 2 }, 8, false)
    expect(r3.next.repeaterSeasons).toBe(FFP_MAX_REPEATER_SEASONS)
    expect(r3.boardTrustPenalty).toBe(12)

    // 休整季：单季 0 档合规满 30 轮（即使短暂 1 档调阵容但无 2 档与扣分），换季清零累犯
    const restHistory = Array.from({ length: FFP_REPEATER_RESET_COMPLIANT_ROUNDS }, (_, i) => ({
      round: i + 1,
      totalCapHit: 700_000,
      capLimit: 750_000,
      tierLevel: 0 as const,
      luxuryTaxDue: 0,
      luxuryTaxPaid: 0,
      revenueWithheld: 0,
      violationPointsAdded: 0,
      pointsDeducted: 0,
      arrearsAfter: 0,
      graceUsed: false,
      taxFactor: 1,
    }))
    const cleared = rollFfpForNextSeason({ ...r3.next, maxTierThisSeason: 1, heavyOverCapRounds: 0, history: restHistory }, 9, false)
    expect(cleared.next.repeaterSeasons).toBe(0)

    // AI 预算在 3 层累犯且余额 <8000 万时主动退回 0 档休整
    expect(aiSeasonTargetCapFromBalance('champions', 60_000_000, 3)).toBe(FFP_SOFT_CAP.champions)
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
      expect(autoRes.status).toBe(400)
      expect(await autoRes.json()).toMatchObject({ error: expect.stringContaining('未启用 FFP') })
      const registeredIds = resolveRegisteredIds(reg.game.roster, reg.game.ffp?.registeredIds, reg.game.lineup)
      const regRes = await fetch(`${base}/api/ffp/registration`, {
        method: 'POST', headers, body: JSON.stringify({ registeredIds }),
      })
      expect(regRes.status).toBe(400)
      const regBody = await regRes.json() as { game: any; revision: number }
      expect(regBody.game.ffp).toEqual(reg.game.ffp)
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

  it('方案 A：S5 起全级别联赛（冠联 / 甲级 / 先锋）薪资帽统一归口 FFP，取消旧董事会硬工资帽拦截与 38:1 滑块；S4 照常保留', () => {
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

    // 3) S5 先锋（乙级）同样统一归口 FFP（20 万软帽，温和缓冲税，无扣分无禁买）
    const s5D2 = createInitialGame(511)
    s5D2.season.index = FFP_START_SEASON
    s5D2.season.tier = 'division2'
    if (s5D2.world) s5D2.world.seasonIndex = FFP_START_SEASON
    evaluateAndRollBoardSeason(s5D2, { seasonIndex: FFP_START_SEASON - 1, tier: 'division2', finish: 6, totalTeams: 20, clubIds: [] })
    expect(isBoardWageCapReplacedByFfp(s5D2)).toBe(true)
    expect(boardEffectiveWageCap(s5D2)).toBeNull()
    expect(boardSliderBounds(s5D2)).toBeNull()
    expect(adjustBoardBudgetSlider(s5D2, -100 * BOARD_WAGE_SLIDER_ROUNDS).ok).toBe(false)
    for (const p of s5D2.roster) {
      p.contract = { clubId: 'player', wage: 0, expiresSeason: FFP_START_SEASON + 2 }
    }
    s5D2.roster[0].contract!.wage = 250_000
    const d2T1 = evaluateClubFfp({ players: s5D2.roster, tier: 'division2', seasonIndex: FFP_START_SEASON, round: 11, clubId: 'player', lineup: s5D2.lineup })
    expect(d2T1.tierLevel).toBe(1)
    expect(d2T1.luxuryTax).toBe(Math.round(50_000 * 0.4))
    expect(d2T1.revCutRate).toBe(0.05)
    expect(d2T1.violationPointsAdded).toBe(0)
    expect(d2T1.transferBanned).toBe(false)
    s5D2.roster[0].contract!.wage = 360_000
    const d2T3 = evaluateClubFfp({ players: s5D2.roster, tier: 'division2', seasonIndex: FFP_START_SEASON, round: 11, clubId: 'player', lineup: s5D2.lineup })
    expect(d2T3.tierLevel).toBe(3)
    expect(d2T3.luxuryTax).toBe(Math.round(60_000 * 0.4 + 80_000 * 0.8 + 20_000 * 1.5))
    expect(d2T3.revCutRate).toBe(0.30)
    expect(d2T3.violationPointsAdded).toBe(0)
    expect(d2T3.transferBanned).toBe(false)

    // 4) S4 仍保留旧董事会有效工资帽与滑块

    const s4Champ = createInitialGame(512)
    s4Champ.season.index = 4
    s4Champ.season.tier = 'champions'
    if (s4Champ.world) s4Champ.world.seasonIndex = 4
    evaluateAndRollBoardSeason(s4Champ, { seasonIndex: 3, tier: 'champions', finish: 3, totalTeams: 20, clubIds: [] })
    expect(isBoardWageCapReplacedByFfp(s4Champ)).toBe(false)
    expect(boardEffectiveWageCap(s4Champ)).toBeGreaterThan(0)
    expect(boardSliderBounds(s4Champ)).not.toBeNull()
  })

  it('autoOptimizeFfpCards 跳过受近 4 轮出战峰值锁定的球员，避免零降帽却把主力退回白卡', () => {
    const game = createInitialGame(514)
    game.season.index = FFP_START_SEASON
    game.season.tier = 'champions'
    game.season.round = 12
    ensureCards(game)
    const starterIdSet = new Set(game.lineup.starters.map(s => s.playerId))
    const starterPlayers = game.roster.filter(p => starterIdSet.has(p.id))
    const nonStarterPlayers = game.roster.filter(p => !starterIdSet.has(p.id))
    const targetPlayers = [...starterPlayers, ...nonStarterPlayers.slice(0, 4)]
    pumpRosterCa(targetPlayers, 1750, targetPlayers.length)

    // 先为全部 11 名首发登记上一轮 1750 CA 出战峰值（本轮降卡立即按峰值算、减额为 0）；
    // 而 4 名非首发替补没有近期出战峰值锁，可正常退卡降帽。
    const ffp = ensureFfpState(game, FFP_START_SEASON)
    const starterIds = starterPlayers.map(p => p.id)
    recordLeagueMatchCa(
      ffp,
      11,
      starterIds.map(id => ({ playerId: `home:${id}`, sourceId: id, side: 'home' as const, minutes: 90, goals: 0, assists: 0, shots: 0, saves: 0, yellow: 0, red: 0, rating: 7 })),
      game.roster,
      'home',
    )

    const opt1 = autoOptimizeFfpCards(game, FFP_SOFT_CAP.champions)
    expect(opt1.ok).toBe(true)
    expect(opt1.changed).toBe(4)
    expect(opt1.totalAfter).toBeLessThan(opt1.totalBefore)
    for (const id of starterIds) {
      const p = game.roster.find(x => x.id === id)!
      expect(caOf(p.attrs, p.positions.GK > 0)).toBeGreaterThan(1700)
    }

    // 仅剩被 4 轮峰值锁死的首发时再次调用：不得为了零减帽而破坏首发配卡
    const opt2 = autoOptimizeFfpCards(game, FFP_SOFT_CAP.champions)
    expect(opt2.ok).toBe(true)
    expect(opt2.changed).toBe(0)
    expect(opt2.totalAfter).toBe(opt1.totalAfter)
    for (const id of starterIds) {
      const p = game.roster.find(x => x.id === id)!
      expect(caOf(p.attrs, p.positions.GK > 0)).toBeGreaterThan(1700)
    }
  })

  it('方案 A/B/C 与 AI 周薪、冲冠 CA 投入与限额加练/累犯冷静期', () => {
    // 冠联 5 档边界核对：750k / 975k / 1,650k / 2,400k（不降白替补也可冲 1700–1800）
    const chTierCheck = createInitialGame(516)
    chTierCheck.season.index = FFP_START_SEASON
    chTierCheck.season.tier = 'champions'
    for (const p of chTierCheck.roster) {
      for (const k of costAttrs(p.positions.GK > 0)) p.attrs[k] = isMainAttr(k, p.positions.GK > 0) ? 800 : 10
      p.contract = { clubId: 'player', wage: 0, expiresSeason: 7 }
    }
    chTierCheck.roster[0].contract!.wage = FFP_CHAMPIONS_TIER1_MAX
    expect(evaluateClubFfp({ players: chTierCheck.roster, tier: 'champions', seasonIndex: 5, round: 12, clubId: 'player', lineup: chTierCheck.lineup }).tierLevel).toBe(1)
    chTierCheck.roster[0].contract!.wage = FFP_CHAMPIONS_TIER2_MAX
    expect(evaluateClubFfp({ players: chTierCheck.roster, tier: 'champions', seasonIndex: 5, round: 12, clubId: 'player', lineup: chTierCheck.lineup }).tierLevel).toBe(2)
    chTierCheck.roster[0].contract!.wage = FFP_CHAMPIONS_TIER3_MAX
    expect(evaluateClubFfp({ players: chTierCheck.roster, tier: 'champions', seasonIndex: 5, round: 12, clubId: 'player', lineup: chTierCheck.lineup }).tierLevel).toBe(3)
    chTierCheck.roster[0].contract!.wage = FFP_CHAMPIONS_TIER3_MAX + 100_000
    expect(evaluateClubFfp({ players: chTierCheck.roster, tier: 'champions', seasonIndex: 5, round: 12, clubId: 'player', lineup: chTierCheck.lineup }).tierLevel).toBe(4)

    // 方案 A + 按现金余额与累犯次数决定 AI FFP 目标档位（有钱即主动升档，不再卡死 0 档）
    expect(aiSeasonTargetCapFromBalance('champions', 8_000_000)).toBe(FFP_SOFT_CAP.champions)
    expect(aiSeasonTargetCapFromBalance('champions', 15_000_000)).toBe(FFP_CHAMPIONS_TIER1_MAX)
    expect(aiSeasonTargetCapFromBalance('champions', 30_000_000)).toBe(1_350_000)
    expect(aiSeasonTargetCapFromBalance('champions', 50_000_000)).toBe(FFP_CHAMPIONS_TIER2_MAX)
    expect(aiSeasonTargetCapFromBalance('champions', 90_000_000)).toBe(2_150_000)
    expect(aiSeasonTargetCapFromBalance('champions', 15_000_000, 2)).toBe(FFP_SOFT_CAP.champions) // 连续超帽 2 季且余额不高时偏保守
    expect(aiSeasonTargetCapFromBalance('champions', 110_000_000, 2)).toBe(FFP_CHAMPIONS_TIER2_MAX)
    expect(isAITitlePushSeason('champions', 1_350_000)).toBe(true)
    expect(isAITitlePushSeason('champions', FFP_CHAMPIONS_TIER1_MAX)).toBe(false)
    expect(isAITitlePushSeason('division1', 520_000)).toBe(true)
    expect(isAITitlePushSeason('division1', 450_000)).toBe(false)
    expect(aiFfpBudgetCap('champions', 90_000_000)).toBe(2_150_000)
    expect(aiFfpBudgetCap('division1', 5_000_000)).toBe(FFP_SOFT_CAP.division1)
    expect(aiFfpBudgetCap('division1', 10_000_000)).toBe(450_000)
    expect(aiFfpBudgetCap('division1', 20_000_000)).toBe(520_000)
    expect(aiFfpBudgetCap('division1', 40_000_000)).toBe(600_000)
    expect(aiFfpBudgetCap('division2', 6_000_000)).toBe(260_000)
    expect(aiFfpBudgetCap('division2', 15_000_000)).toBe(340_000)
    expect(DEFAULT_AI_POACH_MAX_MOVES).toBe(10)
    expect(AI_POACH_BID_WAR_MAX_MULTIPLIER).toBeLessThanOrEqual(1.4)

    // 赛季初锁定目标后：盘中赚到钱可随时升档；仅跌破急救线才回落
    const lockedFfp = { ...createInitialFfpState(5), seasonStartBalance: 90_000_000, seasonTargetCap: 2_150_000 }
    expect(aiFfpBudgetCap('champions', 30_000_000, lockedFfp)).toBe(2_150_000)
    expect(aiFfpBudgetCap('champions', 4_000_000, lockedFfp)).toBe(FFP_SOFT_CAP.champions)
    const lowStartFfp = { ...createInitialFfpState(5), seasonStartBalance: 5_000_000, seasonTargetCap: FFP_SOFT_CAP.champions }
    expect(aiFfpBudgetCap('champions', 30_000_000, lowStartFfp)).toBe(1_350_000)

    // 方案 B：4 档限制期依然禁止纯烧钱，但支持 1) 净降帽互换、2) 卖人回血 75%、3) 底薪特例补员
    const g = createWorldGame(515)
    g.season.index = g.world!.seasonIndex = FFP_START_SEASON
    g.season.tier = 'champions'
    g.season.round = 12
    pumpRosterCa(g.roster, 1820, 18) // > 2,400,000 -> tierLevel 4 transferBanned
    expect(ffpTransferRestrictionError(g)).toContain('4 档')

    const highIncoming = structuredClone(g.aiTeams[0].players[0])
    highIncoming.id = 'incoming-star'
    for (const k of costAttrs(highIncoming.positions.GK > 0)) {
      highIncoming.attrs[k] = isMainAttr(k, highIncoming.positions.GK > 0) ? 1650 : 25
      highIncoming.baseAttrs![k] = isMainAttr(k, highIncoming.positions.GK > 0) ? 1650 : 25
    }
    highIncoming.contract = { clubId: 'ai_1', wage: 30_000, expiresSeason: 7 }
    expect(ffpTransferRestrictionError(g, { incoming: highIncoming })).toContain('超过可用卖人回血额度')

    // 互换出高帽主力 -> 净降帽允许通行
    expect(ffpTransferRestrictionError(g, { incoming: highIncoming, outgoingPlayerIds: [g.roster[0].id] })).toBeNull()

    // 卖掉 2 名高帽主力 -> 回血 75% 额度足够覆盖 1 名新援并消耗额度
    const evalBefore = evaluateClubFfp({ players: g.roster, tier: 'champions', seasonIndex: 5, round: 12, clubId: 'player', lineup: g.lineup })
    const p0Hit = evalBefore.players.find(x => x.playerId === g.roster[0].id)!.capHit
    const p1Hit = evalBefore.players.find(x => x.playerId === g.roster[1].id)!.capHit
    const credit0 = creditFfpRecycledCap(g, g.roster[0])
    creditFfpRecycledCap(g, g.roster[1])
    expect(credit0).toBe(Math.round(p0Hit * FFP_RECYCLED_CAP_RATE))
    expect(g.ffp!.recycledTransferCap).toBe(Math.round(p0Hit * FFP_RECYCLED_CAP_RATE) + Math.round(p1Hit * FFP_RECYCLED_CAP_RATE))
    expect(ffpTransferRestrictionError(g, { incoming: highIncoming })).toBeNull()
    consumeFfpTransferExemption(g, { incoming: highIncoming })
    expect(g.ffp!.recycledTransferCap).toBeLessThan(Math.round(p0Hit * FFP_RECYCLED_CAP_RATE) + Math.round(p1Hit * FFP_RECYCLED_CAP_RATE))

    // 底薪替补/小妖特例（人手不足 25 人 + 周薪 <= 6000 + 低计帽）
    const lowProspect = structuredClone(g.aiTeams[0].players[1])
    lowProspect.id = 'incoming-prospect'
    for (const k of costAttrs(lowProspect.positions.GK > 0)) {
      lowProspect.attrs[k] = isMainAttr(k, lowProspect.positions.GK > 0) ? 800 : 12
      lowProspect.baseAttrs![k] = isMainAttr(k, lowProspect.positions.GK > 0) ? 800 : 12
    }
    lowProspect.contract = { clubId: 'ai_1', wage: 4_000, expiresSeason: 7 }
    g.ffp!.recycledTransferCap = 0
    g.roster = g.roster.slice(0, 22)
    expect(ffpTransferRestrictionError(g, { incoming: lowProspect })).toBeNull()
    consumeFfpTransferExemption(g, { incoming: lowProspect })
    expect(g.ffp!.minExceptionUsed).toBe(1)

    // 方案 C：AI 处于 4 档超帽期间仍允许补缺或签 <=25岁低占帽年轻换血
    const t4State = createAIClub({ id: 'ai_1', tier: 'champions' }, 515)
    t4State.ffp = { ...createInitialFfpState(5), history: [{ round: 10, tier: 'champions', capLimit: 750_000, totalCapHit: 1_700_000, tierLevel: 4, revenueWithheld: 0, luxuryTax: 0, paidLuxuryTax: 0, arrearsAdded: 0, arrearsPaid: 0, violationPointsAdded: 0, pointsDeducted: 0 }] }
    lowProspect.age = 21
    expect(aiFfpAllowsSigning(t4State, lowProspect, false)).toBe(true)
    expect(aiFfpAllowsSigning(t4State, highIncoming, false)).toBe(false)
    expect(aiFfpAllowsSigning(t4State, highIncoming, true)).toBe(true)

    // AI 扣周薪：S1 董事会承担不扣，S2 起按真实周薪扣款，且 S2–S4 不盲目触发花钱加练
    const aiTeam = structuredClone(g.aiTeams[0])
    for (const p of aiTeam.players) p.contract = { clubId: aiTeam.id, wage: 10_000, expiresSeason: 4 }
    const wageSum = rosterWageBill(aiTeam.players)
    expect(wageSum).toBe(aiTeam.players.length * 10_000)

    const s1Club = createAIClub({ id: aiTeam.id, tier: 'champions' }, 515)
    s1Club.economy.balance = 50_000_000
    s1Club.upgradeProgress = -999
    const s1Inc = projectedRoundIncome(s1Club.economy, 'champions')
    advanceAIClub(s1Club, { id: aiTeam.id, tier: 'champions' }, aiTeam, 1, 515, true, 1)
    expect(s1Club.economy.balance).toBe(50_000_000 + s1Inc)

    const s2Club = createAIClub({ id: aiTeam.id, tier: 'champions' }, 515)
    s2Club.economy.balance = 50_000_000
    s2Club.upgradeProgress = -999
    const s2Inc = projectedRoundIncome(s2Club.economy, 'champions')
    const s2Adv = advanceAIClub(s2Club, { id: aiTeam.id, tier: 'champions' }, aiTeam, 1, 515, true, 2)
    expect(s2Adv.paidTrained ?? 0).toBe(0)
    expect(s2Club.economy.balance).toBe(50_000_000 + s2Inc - wageSum)

    // S5 冲冠队（余额 ≥ 1.8亿 -> 3 档目标 1,450,000）：触发合法属性突破 + 成长书补齐 + 限额 CA 专项打磨，且真实拉升首发 CA 并不越界
    const pushTeam = structuredClone(aiTeam)
    for (const p of pushTeam.players) {
      const gk = p.positions.GK > 0
      for (const attr of mainAttrsFor(gk)) p.ceilings[attr] = Math.min(p.ceilings[attr], 1400)
    }
    const starterAvgCa = (tm: typeof pushTeam) => {
      const ids = new Set(tm.lineup.starters.map(s => s.playerId))
      const st = tm.players.filter(p => ids.has(p.id))
      return st.reduce((s, p) => s + caOf(p.attrs, p.positions.GK > 0), 0) / st.length
    }
    const t3Club = createAIClub({ id: pushTeam.id, tier: 'champions' }, 515)
    t3Club.economy.balance = 200_000_000
    t3Club.upgradeProgress = -999
    // 先跑 1 轮常规培养出底卡，再观测连续多轮冲冠特训带来的真实 CA 抬升
    const t3Adv = advanceAIClub(t3Club, { id: pushTeam.id, tier: 'champions' }, pushTeam, 1, 515, true, FFP_START_SEASON)
    expect(t3Club.ffp?.seasonTargetCap).toBe(2_150_000)
    expect(t3Club.paidInvestment?.titlePush).toBe(true)
    expect(t3Adv.booksBought).toBe(AI_TITLE_PUSH_BOOK_CONFIG.maxPerSeason)
    expect(t3Adv.breakthroughs).toBe(AI_TITLE_PUSH_BREAKTHROUGH_CONFIG.champions.maxPerRound)
    expect(t3Adv.paidTrained).toBe(3)
    expect(t3Adv.paidTrainingSpent).toBe(AI_TITLE_PUSH_BOOK_CONFIG.cost + 3 * AI_PAID_TRAINING_CONFIG.champions.titlePushCost)

    const caAfterR1 = starterAvgCa(pushTeam)
    for (let r = 2; r <= 10; r++) {
      advanceAIClub(t3Club, { id: pushTeam.id, tier: 'champions' }, pushTeam, 1, 515 + r, true, FFP_START_SEASON, 515, undefined, r)
    }
    expect(starterAvgCa(pushTeam)).toBeGreaterThan(caAfterR1 + 20)
    // 冲冠打磨严格遵守合法有效上限与 +500 总上限规则，不得触发倒扣夹回
    expect(reconcileAIClubCeilingBreak(pushTeam.id, t3Club, pushTeam)).toBe(false)

    // 校验 AI 买属性突破书与玩家完全一致：每季每种主属性最多 1 本（总计不超过 12 种），且永久绑定到具体球员对象上
    const attrsUsed = t3Club.paidInvestment?.breakthroughAttrsUsed ?? {}
    for (const [attr, count] of Object.entries(attrsUsed)) {
      expect(SHOP_BREAKTHROUGH_BOOK_ATTRS).toContain(attr)
      expect(count).toBeLessThanOrEqual(SHOP_BREAKTHROUGH_BOOK_SEASON_CAP)
    }
    expect(t3Club.paidInvestment!.breakthroughs).toBeLessThanOrEqual(SHOP_BREAKTHROUGH_BOOK_ATTRS.length * SHOP_BREAKTHROUGH_BOOK_SEASON_CAP)
    const brokenPlayer = pushTeam.players.find(p => Object.values(p.attrBreakthroughCounts ?? {}).some(v => (v ?? 0) > 0))!
    expect(brokenPlayer).toBeDefined()
    const brokenAttr = Object.keys(brokenPlayer.attrBreakthroughCounts!)[0] as keyof typeof brokenPlayer.ceilings
    const strippedCopy = untrainedPlayer(brokenPlayer)
    // 退回白卡/转会后，吃书上限仍牢牢绑定在该球员身上，不丢失也不污染其他队友
    expect(strippedCopy.attrBreakthroughCounts?.[brokenAttr]).toBe(brokenPlayer.attrBreakthroughCounts?.[brokenAttr])
    expect(strippedCopy.ceilings[brokenAttr]).toBe(brokenPlayer.ceilings[brokenAttr])

    // 单季加练与突破次数均受严格上限控制，达到上限后不再继续扣费
    t3Club.paidInvestment!.paidTrainings = AI_PAID_TRAINING_CONFIG.champions.titlePushMaxPerSeason
    t3Club.paidInvestment!.breakthroughs = AI_TITLE_PUSH_BREAKTHROUGH_CONFIG.champions.maxPerSeason
    const cappedAdv = advanceAIClub(t3Club, { id: pushTeam.id, tier: 'champions' }, pushTeam, 1, 530, true, FFP_START_SEASON, 515, undefined, 11)
    expect(cappedAdv.paidTrained ?? 0).toBe(0)
    expect(cappedAdv.breakthroughs ?? 0).toBe(0)
    expect(cappedAdv.booksBought ?? 0).toBe(0)
  })

  it('AI 察觉上限瓶颈时仅追逐未获得的杯赛/成就上限，并在赛中落实不收脚与不提前换下头号射手', () => {
    const g = createWorldGame(521)
    const aiTeam = structuredClone(g.aiTeams[0])
    const club = { id: 'd1_01', tier: 'champions' as const } // 无传奇教练加成（coachBonus = 0）
    const state = createAIClub(club, 521)
    // 把首发主属性拉到接近当前上限，触发瓶颈感知
    const starterIds = new Set(aiTeam.lineup.starters.map(s => s.playerId))
    for (const p of aiTeam.players) {
      if (!starterIds.has(p.id)) continue
      const gk = p.positions.GK > 0
      for (const attr of mainAttrsFor(gk)) p.attrs[attr] = p.ceilings[attr]
    }
    const goal1 = evaluateAICeilingGoal(state, club, aiTeam, FFP_START_SEASON)
    expect(goal1.bottlenecked).toBe(true)
    expect(goal1.targetCups).toContain('cross')
    expect(goal1.targetCups).toContain('champions')
    expect(goal1.targetAchievements).toContain('feat_league_streak_5')
    expect(goal1.targetAchievements).toContain('feat_five_goals_player')

    // 一旦已获得星联杯（+250，最高档杯赛上限）和 5 连胜成就，不再把已获得的杯赛/成就放进追逐目标
    state.cupCeilingClaims = { cross: true }
    state.achievements = { version: 1, unlocked: { feat_league_streak_5: 1 }, claimed: { feat_league_streak_5: 1 } }
    const goal2 = evaluateAICeilingGoal(state, club, aiTeam, FFP_START_SEASON)
    expect(goal2.targetCups).not.toContain('cross')
    expect(goal2.targetCups).not.toContain('champions')
    expect(goal2.targetAchievements).not.toContain('feat_league_streak_5')
    expect(goal2.targetAchievements).toContain('feat_league_streak_10')

    // 赛中追射手成就（goalHunt）：两球领先不切慢节奏养老，且保留头号前锋在场打满
    const homeInput = teamInputFromAI(aiTeam, undefined, { aiCoach: true, aiCeilingChase: { goalHunt: true } })
    const awayInput = teamInputFromAI(structuredClone(g.aiTeams[1]), undefined, { aiCoach: true })
    const homeState = buildMatchTeam(homeInput, 'home')
    const awayState = buildMatchTeam(awayInput, 'away')
    const striker = homeState.players.find(p => p.onPitch && p.position === 'ST') ?? homeState.players.find(p => p.onPitch && p.position !== 'GK')!
    striker.stats.goals = 2
    const phase = evaluateAICoachTactics(homeState, awayState, { minute: 65, scoreDiff: 3 })
    expect(phase?.phaseId).toBe('ai_goal_hunt')
    expect(phase?.mentality).toBe('attack')

    striker.stamina = striker.maxStamina * 0.68
    const subbedOut: string[] = []
    executeAICoachSubs({
      team: homeState,
      clockSeconds: 75 * 60,
      durationSeconds: 90 * 60,
      scoreDiff: 3,
      availableBench: () => homeState.bench.filter(b => !b.cameOff),
      substitute: (outId) => {
        subbedOut.push(outId)
        return true
      },
    })
    expect(subbedOut).not.toContain(striker.id)
  })

  it('总览页 FFP 注册提示：开季第 1–6 轮不满足时持续提示直至第 6 轮锁定，大名单含未注册/超帽/欠税全季持续警示', () => {
    const game = createInitialGame(533)
    game.season.index = FFP_START_SEASON
    game.season.tier = 'champions'
    game.season.round = 1
    if (game.world) game.world.seasonIndex = FFP_START_SEASON
    // 压低属性和薪资，先把 22 名全队成年球员放到完全合规状态
    for (const p of game.roster) {
      p.age = 24
      for (const k of costAttrs(p.positions.GK > 0)) p.attrs[k] = isMainAttr(k, p.positions.GK > 0) ? 700 : 10
      p.contract = { clubId: 'player', wage: 5_000, expiresSeason: 7 }
    }
    const baseSeniors = game.roster.length
    expect(ffpOverviewAlert(game)).toBeNull()

    // 加入 4 名 U20 球员（成年非免额仍 ≤ 25 且未超帽），不误报
    for (let i = 0; i < 4; i++) {
      const u20 = structuredClone(game.roster[0])
      u20.id = `u20_ok_${i}`
      u20.name = `小将${i}`
      u20.age = 19
      game.roster.push(u20)
    }
    expect(ffpOverviewAlert(game)).toBeNull()

    // 再加入 5 名成年非免额球员（成年非免额 > 25，产生未注册成年球员）
    for (let i = 0; i < 5; i++) {
      const adult = structuredClone(game.roster[0])
      adult.id = `adult_extra_${i}`
      adult.name = `成年外援${i}`
      adult.age = 25
      game.roster.push(adult)
    }
    // 第 1 轮与第 6 轮（未赛完）：持续提示直至第 6 轮截止
    const r1Alert = ffpOverviewAlert(game)
    expect(r1Alert).not.toBeNull()
    expect(r1Alert!.severity).toBe('warn')
    expect(r1Alert!.inOpeningWindow).toBe(true)
    expect(r1Alert!.roundsUntilLock).toBe(FFP_FREE_REG_MAX_ROUND)
    expect(r1Alert!.unregisteredSeniorCount).toBe(baseSeniors + 5 - FFP_MAX_REGISTERED)
    expect(r1Alert!.title).toContain(`第 ${FFP_FREE_REG_MAX_ROUND} 轮`)

    game.season.round = FFP_FREE_REG_MAX_ROUND
    const r6Alert = ffpOverviewAlert(game)
    expect(r6Alert).not.toBeNull()
    expect(r6Alert!.roundsUntilLock).toBe(1)

    // 第 6 轮完赛进入第 7 轮后：若薪资帽合规且 18 人名单无未注册球员，开季窗口提示自动消失
    for (const f of game.season.fixtures) {
      if (f.round <= FFP_FREE_REG_MAX_ROUND) f.played = true
    }
    game.season.round = FFP_FREE_REG_MAX_ROUND + 1
    expect(ffpOverviewAlert(game)).toBeNull()

    // 但若把一名未注册成年球员放入 18 人比赛大名单：即使过了第 6 轮依然报红警示
    const reg = resolveFfpRegistration(game.roster, game.ffp?.registeredIds, game.lineup, ffpClubContext(game))
    const unreg = game.roster.find(p => !reg.eligibleIds.includes(p.id))!
    expect(unreg).toBeDefined()
    game.ffp = ensureFfpState(game, FFP_START_SEASON)
    game.ffp.registeredIds = [...reg.seniorIds]
    game.lineup.bench[0] = unreg.id
    const lineupBad = ffpOverviewAlert(game)
    expect(lineupBad).not.toBeNull()
    expect(lineupBad!.severity).toBe('bad')
    expect(lineupBad!.unregisteredInLineup).toContain(unreg.name)

    // 换回合规替补但把薪资拉超 FFP 软帽：继续提示超帽
    const regBench = game.roster.find(p => reg.eligibleIds.includes(p.id) && !game.lineup.starters.some(s => s.playerId === p.id) && !game.lineup.bench.includes(p.id))!
    game.lineup.bench[0] = regBench.id
    const starter = game.roster.find(p => p.id === game.lineup.starters[0].playerId)!
    starter.contract!.wage = FFP_SOFT_CAP.champions + 200_000
    const capBad = ffpOverviewAlert(game)
    expect(capBad).not.toBeNull()
    expect(capBad!.tierLevel).toBeGreaterThanOrEqual(2)
    expect(capBad!.severity).toBe('bad')

    // S4 未启用 FFP 或赛季已结束均不提示
    game.season.index = FFP_START_SEASON - 1
    if (game.world) game.world.seasonIndex = FFP_START_SEASON - 1
    expect(ffpOverviewAlert(game)).toBeNull()
  })

  it('AI FFP 分级柔降控帽：不再把超帽替补砍回白板，保留技能与 1200–1500 CA，并解放被锁死的板凳高卡球星', () => {
    const g = createInitialGame(544)
    const aiTeam = structuredClone(g.aiTeams[0])
    aiTeam.tier = 'champions'
    const club = { id: aiTeam.id, tier: 'champions' as const }
    const aiState = createAIClub(club, 544)
    aiState.economy.balance = 5_000_000 // < 10M -> 冠联 0 档目标帽 750,000
    aiState.cupCeilingClaims = { champions: true } // 具备突破 1500 主属性上限的冠军杯奖励

    // 给全队装上 1720 CA 高卡 + 技能，并把一名替补球星拉到全队最高 1830 CA（模拟马特乌斯/克洛泽）
    const starterIds = new Set(aiTeam.lineup.starters.map(s => s.playerId))
    const benchStar = aiTeam.players.find(p => !starterIds.has(p.id) && p.positions.GK === 0)!
    expect(benchStar).toBeDefined()
    for (let i = 0; i < aiTeam.players.length; i++) {
      const p = aiTeam.players[i]
      const gk = p.positions.GK > 0
      const target = p.id === benchStar.id ? 1830 : (gk ? 1120 : 1720)
      const ratio = Math.sqrt(target / 1500)
      const attrs = { ...p.attrs }
      for (const key of costAttrs(gk)) {
        attrs[key] = isMainAttr(key, gk) ? Math.min(2000, Math.round(1500 * ratio)) : Math.min(40, Math.round(20 + Math.max(0, target - 1500) / 15))
      }
      p.contract = { clubId: aiTeam.id, wage: 4_000, expiresSeason: 7 }
      const cardSkills = gk ? [...p.skills] : (['box_hunter', 'through_ball'] as const)
      const cardTiers = gk ? { ...(p.skillTiers ?? {}) } : { box_hunter: 'gold' as const, through_ball: 'silver' as const }
      aiState.cards[String(i)] = {
        rating: caOf(attrs, gk),
        attrs,
        skills: [...cardSkills],
        skillTiers: cardTiers,
        owner: `${p.id}|${p.enName}`,
      }
    }
    equipAICards(aiState, aiTeam.players, aiTeam.id)

    // 1) 直接执行分级柔降控帽：全队压回 ≤ 750,000，且所有外场高卡球员至少保留 ≥ 1200 CA 与原有技能（绝不砍回 200+ 白板）
    const { evaluation } = applyAIFfpCardBudget(aiState, club, aiTeam, FFP_START_SEASON, 13)
    expect(evaluation!.totalCapHit).toBeLessThanOrEqual(FFP_SOFT_CAP.champions)
    for (const p of aiTeam.players) {
      if (p.positions.GK > 0) continue
      expect(caOf(p.attrs, false)).toBeGreaterThanOrEqual(AI_FFP_ZERO_PAYROLL_CA - 5)
      expect(p.skills).toContain('box_hunter')
    }
    // 替补席优先保留在 1500 CA 左右或按预算回填，仓库里的 1830 成品卡完整无损
    const benchStarSlot = aiTeam.players.findIndex(p => p.id === benchStar.id)
    expect(aiState.cards[String(benchStarSlot)].rating).toBeGreaterThan(1780)
    const benchOutfield = aiTeam.players.filter(p => aiTeam.lineup.bench.includes(p.id) && p.positions.GK === 0)
    expect(benchOutfield.every(p => caOf(p.attrs, false) >= AI_FFP_ZERO_PAYROLL_CA - 5)).toBe(true)

    // 2) 模拟旧版遗留现场：把 benchStar 强行扒成白板卡并留在替补，验证 reconcileAIFfpCardBudgets 幂等自愈并让 benchStar 顶进首发
    benchStar.attrs = { ...(benchStar.baseAttrs ?? benchStar.attrs) }
    expect(caOf(benchStar.attrs, false)).toBeLessThan(600)
    const fakeWorld = { clubs: [club as any], seasonIndex: FFP_START_SEASON }
    const teamsMap = { [club.id]: aiTeam }
    const aiMap = { [club.id]: aiState }
    const healed = reconcileAIFfpCardBudgets(fakeWorld, teamsMap, aiMap, {}, 13)
    expect(healed).toEqual([club.id])
    expect(caOf(benchStar.attrs, false)).toBeGreaterThanOrEqual(AI_FFP_SOFT_TRIM_CA - 5)
    expect(aiTeam.lineup.starters.some(s => s.playerId === benchStar.id)).toBe(true)
    expect(evaluateClubFfp({ players: aiTeam.players, tier: 'champions', seasonIndex: FFP_START_SEASON, round: 13, clubId: club.id, isAI: true, ffp: aiState.ffp, lineup: aiTeam.lineup }).totalCapHit).toBeLessThanOrEqual(FFP_SOFT_CAP.champions)
    // 幂等校验：二次调用不再重复修改
    expect(reconcileAIFfpCardBudgets(fakeWorld, teamsMap, aiMap, {}, 13)).toEqual([])

    // 3) 一旦资金充裕（30M -> 冠联 2 档 1,350,000），AI 自动升档释放仓库高卡战力，不再卡死在 0 档
    aiState.economy.balance = 30_000_000
    expect(reconcileAIFfpCardBudgets(fakeWorld, teamsMap, aiMap, {}, 13)).toEqual([club.id])
    const upgradedHit = evaluateClubFfp({ players: aiTeam.players, tier: 'champions', seasonIndex: FFP_START_SEASON, round: 13, clubId: club.id, isAI: true, ffp: aiState.ffp, lineup: aiTeam.lineup }).totalCapHit
    expect(upgradedHit).toBeGreaterThan(FFP_SOFT_CAP.champions)
    expect(upgradedHit).toBeLessThanOrEqual(1_350_000)
  })

  it('正式杯赛与联赛同轮记录滚动峰值 CA 时保留最高值，防止杯赛穿高卡后联赛换低卡逃帽', () => {
    const game = createInitialGame(522)
    game.season.index = FFP_START_SEASON
    game.season.tier = 'champions'
    game.season.round = 11
    const ffp = ensureFfpState(game, FFP_START_SEASON)
    const star = game.roster.find(p => p.positions.GK === 0)!
    const stat = [{ playerId: `home:${star.id}`, sourceId: star.id, side: 'home' as const, minutes: 90, goals: 1, assists: 0, shots: 3, saves: 0, yellow: 0, red: 0, rating: 8 }]

    // 1) 杯赛穿高卡（1750 CA）登场并记入第 11 轮峰值
    pumpRosterCa([star], 1750, 1)
    const cupCa = Math.round(caOf(star.attrs, false) * 10) / 10
    recordLeagueMatchCa(ffp, 11, stat, game.roster, 'home')
    expect(ffp.recentMatchCa?.[star.id]).toEqual([{ round: 11, ca: cupCa }])

    // 2) 同轮联赛前把高卡卸成低卡（900 CA）登场：不得覆盖刚记入的杯赛高 CA 峰值
    pumpRosterCa([star], 900, 1)
    const leagueCa = Math.round(caOf(star.attrs, false) * 10) / 10
    expect(leagueCa).toBeLessThan(cupCa)
    recordLeagueMatchCa(ffp, 11, stat, game.roster, 'home')
    expect(ffp.recentMatchCa?.[star.id]).toEqual([{ round: 11, ca: cupCa }])

    // 3) 评估第 11 轮 FFP 时按杯赛峰值 CA 计帽
    const evalRes = evaluateClubFfp({ players: game.roster, tier: 'champions', seasonIndex: FFP_START_SEASON, round: 11, clubId: 'player', ffp, lineup: game.lineup })
    const row = evalRes.players.find(p => p.playerId === star.id)!
    expect(row.rollingPeakCa).toBe(cupCa)
    expect(row.effectiveCa).toBe(cupCa)
  })

  it('previewStrongestSquadFfp 按仓库最高 CA 卡试算最强阵容 FFP 档位与影响，且不修改当前阵容属性', () => {
    const game = createInitialGame(525)
    game.season.index = FFP_START_SEASON
    game.season.tier = 'champions'
    game.season.round = 12
    ensureCards(game)
    // 当前阵容保持低配白卡（0 档），同时在仓库中为 15 名外场球员放入高 CA 成品卡
    const outfield = game.roster.filter(p => p.positions.GK === 0).slice(0, 15)
    const beforeCas = outfield.map(p => caOf(p.attrs, false))
    const clonedForCards = structuredClone(outfield)
    pumpRosterCa(clonedForCards, 1800, clonedForCards.length)
    game.cards = clonedForCards.map((p, idx) => ({
      id: `strong-card-${idx}`,
      playerId: p.id,
      serial: idx + 1,
      name: `${p.name} 巅峰卡`,
      attrs: { ...p.attrs },
      positions: { ...p.positions },
      skills: [...p.skills],
      createdAt: Date.now(),
    }))

    const cur = previewGameFfp(game)
    const strongest = previewStrongestSquadFfp(game)
    expect(cur.tierLevel).toBe(0)
    expect(strongest.upgradedRegisteredPlayers).toBe(15)
    expect(strongest.totalCapHit).toBeGreaterThan(cur.totalCapHit)
    expect(strongest.tierLevel).toBeGreaterThanOrEqual(2)
    expect(strongest.impact.tierLabel).toContain(`${strongest.tierLevel} 档`)
    expect(strongest.impact.summary).toContain('常规每轮奢侈税')
    // 纯只读试算，不修改玩家当前装备属性
    expect(outfield.map(p => caOf(p.attrs, false))).toEqual(beforeCas)
  })
})
