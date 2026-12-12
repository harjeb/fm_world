import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EconomyState, MatchContext } from '../src/game/types.ts'
import { ALL_ATTRIBUTES } from '../src/game/types.ts'
import { UNPAID_PERFORMANCE, economyOf, matchPerformanceOf, payWageArrears, payWageBill, wageArrearsOf } from '../src/game/economy.ts'
import { buildMatchEngineForGame } from '../src/game/match/setup.ts'
import type { MatchEngine } from '../src/game/match/engine.ts'
import { attrRating, attrStorage, matchAttrRating } from '../src/game/scale.ts'
import {
  RENEWAL_WAGE_CAP,
  STAR_WAGE_FLOOR,
  WAGE_CAP,
  YOUTH_FIRST_RENEWAL_DISCOUNT,
  advanceWorldSeason,
  createWorldGame,
  previewContractRenewal,
  recalibrateRenewedContractWages,
  repairInflatedContractWages,
  wageForPlayer,
} from '../src/game/world.ts'
import { PLAYER_SEEDS, createPlayerFromSeed } from '../src/game/data/players.ts'
import { renewContract } from '../src/game/market.ts'
import { MIN_SQUAD } from '../src/game/squad.ts'
import { RENEWAL_WAGE_RECALIBRATION_ID, recalibrateLegacyRenewalWages } from '../src/game/compensation.ts'
import { YOUTH_WAGE } from '../src/game/youth.ts'
import { caOf } from '../src/game/ca.ts'

describe('欠薪', () => {
  it('发薪时余额不够就记欠薪；下次发薪先补欠薪再发本轮的', () => {
    const economy = { balance: 100 } as EconomyState
    expect(payWageBill(economy, 300)).toBe(100)
    expect(economy.balance).toBe(0)
    expect(economy.wageArrears).toBe(200)
    economy.balance = 1000
    expect(payWageBill(economy, 300)).toBe(500)
    expect(economy.balance).toBe(500)
    expect(economy.wageArrears).toBeUndefined()
  })

  it('手动补发必须一次还清；还清后恢复正常发挥', () => {
    const game = createWorldGame(6100)
    const economy = economyOf(game)
    economy.balance = 50
    economy.wageArrears = 80
    expect(matchPerformanceOf(game)).toBe(UNPAID_PERFORMANCE)
    expect(payWageArrears(game)).toMatchObject({ ok: false, error: expect.stringContaining('还差 30') })
    expect(wageArrearsOf(game)).toBe(80)
    economy.balance = 200
    expect(payWageArrears(game)).toMatchObject({ ok: true, paid: 80 })
    expect(economy.balance).toBe(120)
    expect(wageArrearsOf(game)).toBe(0)
    expect(matchPerformanceOf(game)).toBe(1)
  })

  it('欠薪时一线队在比赛里所有属性减半，存档里的球员属性不变', () => {
    const game = createWorldGame(6101)
    const ai = game.aiTeams[0]
    const context: MatchContext = { isLeague: false, opponentId: ai.id, opponentName: ai.name, seed: 7, homeAway: 'home', durationSeconds: 900 }
    const starterId = game.lineup.starters[0].playerId
    const player = game.roster.find((item) => item.id === starterId)!
    const gk = player.positions.GK > 0
    const before = structuredClone(player.attrs)
    const inMatch = (engine: MatchEngine) => engine.state.teams[0].players.find((item) => item.sourceId === starterId)!

    const paid = inMatch(buildMatchEngineForGame(game, context, ai, Date.now(), undefined, 2) as MatchEngine)
    expect(paid.attrs.passing).toBeCloseTo(matchAttrRating('passing', before.passing, gk), 6)

    economyOf(game).wageArrears = 1
    const unpaid = inMatch(buildMatchEngineForGame(game, context, ai, Date.now(), undefined, 2) as MatchEngine)
    for (const key of ALL_ATTRIBUTES) {
      expect(unpaid.attrs[key], key).toBeCloseTo(matchAttrRating(key, before[key] * UNPAID_PERFORMANCE, gk), 6)
    }
    expect(player.attrs).toEqual(before)
  })
})

describe('欠薪的总览提示', () => {
  beforeEach(() => {
    const store = new Map<string, string>()
    const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value), removeItem: (key: string) => store.delete(key) }
    vi.stubGlobal('localStorage', storage)
    vi.stubGlobal('window', { localStorage: storage, location: { search: '', hash: '', origin: 'http://localhost' }, addEventListener() {}, matchMedia: () => ({ matches: false }) })
    vi.stubGlobal('document', { documentElement: { dataset: {} }, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} })
  })
  afterEach(() => { vi.unstubAllGlobals() })

  it('欠薪时总览最上面显示欠多少、只发挥 50%，余额够时可以补发', async () => {
    const { game } = await import('../src/ui/state.ts')
    const { renderHome } = await import('../src/ui/screens/home.ts')
    delete economyOf(game).wageArrears
    expect(renderHome()).not.toContain('arrears-alert')

    economyOf(game).balance = 1_000
    economyOf(game).wageArrears = 5_000
    let home = renderHome()
    expect(home).toContain('arrears-alert')
    expect(home).toContain('欠薪 5,000')
    expect(home).toContain('50%')
    expect(home).toMatch(/data-action="pay-wage-arrears" disabled/)
    expect(home.indexOf('arrears-alert')).toBeLessThan(home.indexOf('class="dash"'))

    economyOf(game).balance = 9_000
    home = renderHome()
    expect(home).toMatch(/data-action="pay-wage-arrears" >/)
  })
})

describe('工资口径与存量天价合同修复', () => {
  it('wageForPlayer 只按原始属性 baseAttrs 计算并封顶，培养/装卡后不会指数爆炸', () => {
    const game = createWorldGame(6102)
    const player = game.roster.find((p) => p.positions.GK === 0)!
    const baseWage = wageForPlayer(player)
    expect(baseWage).toBeGreaterThanOrEqual(500)
    expect(baseWage).toBeLessThan(10_000)

    // 模拟 AI 长期培养或装备高阶球员卡，把当前 attrs 拉到 CA ~600（baseAttrs 保持原始）
    player.baseAttrs = structuredClone(player.baseAttrs ?? player.attrs)
    for (const key of ALL_ATTRIBUTES) {
      player.attrs[key] = attrStorage(key, 65, false)
    }
    expect(wageForPlayer(player)).toBe(baseWage)

    // 即使原始属性极高，也不超过单人封顶上限 WAGE_CAP
    for (const key of ALL_ATTRIBUTES) {
      player.baseAttrs[key] = attrStorage(key, 95, false)
    }
    expect(wageForPlayer(player)).toBe(WAGE_CAP)
  })

  it('真实球星默认签约工资不低于保底 STAR_WAGE_FLOOR，且显著高于同 CA 随机球员', () => {
    const lowTierStar = createPlayerFromSeed(PLAYER_SEEDS.find((seed) => seed.tier === 3)!)
    const topLegend = PLAYER_SEEDS
      .filter((seed) => seed.tier === 5)
      .map((seed) => createPlayerFromSeed(seed))
      .sort((a, b) => wageForPlayer(b) - wageForPlayer(a))[0]!
    const cloneAsRandom = structuredClone(lowTierStar)
    delete cloneAsRandom.starKey

    const starWage = wageForPlayer(lowTierStar)
    const randomWage = wageForPlayer(cloneAsRandom)
    expect(starWage).toBeGreaterThanOrEqual(STAR_WAGE_FLOOR)
    expect(starWage).toBeGreaterThan(randomWage * 1.4)
    expect(wageForPlayer(topLegend)).toBeGreaterThanOrEqual(20_000)
    expect(wageForPlayer(topLegend)).toBeLessThanOrEqual(WAGE_CAP)

    // 顶级球星在 WAGE_CAP 签约后，续约仍有空间涨薪（上限 RENEWAL_WAGE_CAP）
    const game = createWorldGame(6105)
    topLegend.contract = { clubId: 'player', wage: WAGE_CAP, expiresSeason: 2 }
    game.roster.push(topLegend)
    const preview = previewContractRenewal(game, topLegend, 4)
    // 顶级球星（初始 25,000 满薪、高练度成长）首次常规续约涨幅控制在约 30%–40%
    const primeStar = structuredClone(topLegend)
    primeStar.age = 24
    for (const key of ALL_ATTRIBUTES) primeStar.attrs[key] = attrStorage(key, 90, false)
    primeStar.contract = { clubId: 'player', wage: WAGE_CAP, expiresSeason: 2 }
    const first3y = previewContractRenewal(game, primeStar, 3)
    expect(first3y.raisePct).toBeGreaterThanOrEqual(28)
    expect(first3y.raisePct).toBeLessThanOrEqual(40)
    const first5y = previewContractRenewal(game, primeStar, 5)
    expect(first5y.raisePct).toBeGreaterThanOrEqual(30)
    expect(first5y.raisePct).toBeLessThanOrEqual(40)
    expect(first5y.demandedWage).toBeLessThanOrEqual(RENEWAL_WAGE_CAP)
  })

  it('repairInflatedContractWages 修复天价存量合同且不伤及正常签约、渐进加薪续约与青训合同', () => {
    const game = createWorldGame(6103)
    const [inflated, normal, renewed, youth] = game.roster
    const fair0 = wageForPlayer(inflated)
    const fair1 = wageForPlayer(normal)
    const fair2 = wageForPlayer(renewed)

    inflated.contract = { clubId: 'player', wage: 484_471_900, expiresSeason: 4 }
    normal.contract = { clubId: 'player', wage: fair1, expiresSeason: 4 }
    const progressiveWage = Math.min(RENEWAL_WAGE_CAP, Math.round((fair2 * 2.2) / 50) * 50)
    renewed.contract = { clubId: 'player', wage: progressiveWage, expiresSeason: 6, renewals: 3 }
    youth.contract = { clubId: 'player', wage: 100, expiresSeason: 5 }

    expect(repairInflatedContractWages([inflated, normal, renewed, youth])).toBe(true)
    expect(inflated.contract.wage).toBe(fair0)
    expect(normal.contract.wage).toBe(fair1)
    expect(renewed.contract.wage).toBe(progressiveWage)
    expect(youth.contract.wage).toBe(100)
    // 幂等：再次调用不再修改
    expect(repairInflatedContractWages([inflated, normal, renewed, youth])).toBe(false)
  })

  it('续约支持 3-5 年、提前续约与历次渐进加薪，同时把残留天价合同拉回合理区间', () => {
    const game = createWorldGame(6104)
    const player = game.roster.find((p) => p.positions.GK === 0)!
    const fair = wageForPlayer(player)
    player.baseAttrs = structuredClone(player.baseAttrs ?? player.attrs)
    for (const key of ALL_ATTRIBUTES) player.attrs[key] = attrStorage(key, 68, false)
    player.contract = { clubId: 'player', wage: 83_322_200, expiresSeason: 4 }

    // 2 年合同被拒（要求 3-5 年）；3 年合同未晚于现有第 4 赛季也被拒
    expect(renewContract(game, player.id, 2).ok).toBe(false)
    expect(renewContract(game, player.id, 3).ok).toBe(false)

    // 剩余 3 季可提前续约 4 或 5 年，同时天价合同回到封顶内合理涨薪
    const firstPreview = previewContractRenewal(game, player, 4)
    expect(firstPreview.isEarlyRenewal).toBe(true)
    expect(firstPreview.canRenew).toBe(true)
    expect(firstPreview.demandedWage).toBeGreaterThan(fair)
    expect(firstPreview.demandedWage).toBeLessThanOrEqual(RENEWAL_WAGE_CAP)
    expect(renewContract(game, player.id, 4).ok).toBe(true)
    const firstWage = player.contract.wage
    expect(firstWage).toBe(firstPreview.demandedWage)
    expect(player.contract.expiresSeason).toBe(5)
    expect(player.contract.renewals).toBe(1)

    // 再提前续约到 5 年：工资应在前一次基础上继续上涨
    expect(renewContract(game, player.id, 5).ok).toBe(true)
    const secondWage = player.contract.wage
    expect(secondWage).toBeGreaterThan(firstWage)
    expect(player.contract.expiresSeason).toBe(6)
    expect(player.contract.renewals).toBe(2)

    // 已签满 5 年（第 1 赛季签至第 6 赛季）禁止重复续约
    expect(previewContractRenewal(game, player).canRenew).toBe(false)
    expect(renewContract(game, player.id, 5).ok).toBe(false)

    // 进入第 3 赛季后剩余 3 季，可再次提前续约且工资继续递涨
    game.world!.seasonIndex = 3
    game.season.index = 3
    expect(renewContract(game, player.id, 4).ok).toBe(true)
    expect(player.contract.wage).toBeGreaterThan(secondWage)
    expect(player.contract.expiresSeason).toBe(7)
    expect(player.contract.renewals).toBe(3)
  })

  it('1500 CA 高练度普通球员续约按比例成长不崩盘，高龄涨幅放缓，青训首次续约享 75 折', () => {
    const game = createWorldGame(6106)
    game.world!.seasonIndex = 4
    game.season.index = 4
    const baseOutfield = game.roster.find((p) => p.positions.GK === 0)!
    baseOutfield.baseAttrs = structuredClone(baseOutfield.baseAttrs ?? baseOutfield.attrs)
    // 把当前属性拉到高练度（CA ~1100+，caGain ~900+）
    for (const key of ALL_ATTRIBUTES) baseOutfield.attrs[key] = attrStorage(key, 86, false)
    const fair = wageForPlayer(baseOutfield)

    // 1. 普通低薪主力大幅成长后，续约应明显涨薪但绝不再被线性 caGain*4.5 顶到 6000+
    const young = structuredClone(baseOutfield)
    young.age = 23
    young.contract = { clubId: 'player', wage: fair, expiresSeason: 4 }
    const youngPreview = previewContractRenewal(game, young, 5)
    expect(youngPreview.isYouthFirstRenewal).toBe(false)
    expect(youngPreview.demandedWage).toBeGreaterThan(Math.round(fair * 1.4))
    expect(youngPreview.demandedWage).toBeLessThan(3_500)

    // 2. 30 岁与 32+ 岁老将的续约涨幅逐档收窄
    const veteran30 = structuredClone(young)
    veteran30.age = 30
    veteran30.contract = { clubId: 'player', wage: 8_000, expiresSeason: 4 }
    const veteran33 = structuredClone(young)
    veteran33.age = 33
    veteran33.contract = { clubId: 'player', wage: 8_000, expiresSeason: 4 }
    const prime = structuredClone(young)
    prime.age = 24
    prime.contract = { clubId: 'player', wage: 8_000, expiresSeason: 4 }
    const primeDem = previewContractRenewal(game, prime, 3).demandedWage
    const vet30Dem = previewContractRenewal(game, veteran30, 3).demandedWage
    const vet33Dem = previewContractRenewal(game, veteran33, 3).demandedWage
    expect(primeDem).toBeGreaterThan(vet30Dem)
    expect(vet30Dem).toBeGreaterThan(vet33Dem)
    expect(vet33Dem).toBeGreaterThan(8_000)

    // 3. 青训球员首次续约享 75 折母队优惠，第二次续约恢复正常身价
    const youthStar = structuredClone(baseOutfield)
    youthStar.age = 19
    // 给高潜青训设定较高基础属性（fairWage 约 4000–6000），便于检验 75 折差额
    for (const key of ALL_ATTRIBUTES) youthStar.baseAttrs![key] = attrStorage(key, 42, false)
    youthStar.youthOrigin = { club: game.clubName, enrolledAt: 1, promotedAt: 2, transferAfter: 3 }
    youthStar.contract = { clubId: 'player', wage: YOUTH_WAGE, expiresSeason: 4 }

    const nonYouthPeer = structuredClone(youthStar)
    delete nonYouthPeer.youthOrigin
    const youthFirst = previewContractRenewal(game, youthStar, 5)
    const peerFirst = previewContractRenewal(game, nonYouthPeer, 5)
    expect(youthFirst.isYouthFirstRenewal).toBe(true)
    expect(peerFirst.isYouthFirstRenewal).toBe(false)
    expect(youthFirst.marketFairWage).toBeLessThan(peerFirst.marketFairWage)
    expect(youthFirst.marketFairWage / peerFirst.marketFairWage).toBeCloseTo(YOUTH_FIRST_RENEWAL_DISCOUNT, 1)
    expect(youthFirst.demandedWage).toBeLessThan(peerFirst.demandedWage)

    // 第二次续约不再享首次 75 折
    youthStar.contract = { clubId: 'player', wage: youthFirst.demandedWage, expiresSeason: 6, renewals: 1 }
    const youthSecond = previewContractRenewal(game, youthStar, 5)
    expect(youthSecond.isYouthFirstRenewal).toBe(false)
    expect(youthSecond.demandedWage).toBeGreaterThan(youthFirst.demandedWage)
  })

  it('一次性旧公式续约工资回调：只降不升、不影响未续约球员、记账幂等', () => {
    const game = createWorldGame(6107)
    game.world!.seasonIndex = 3
    game.season.index = 3
    const [renewedHigh, renewedLow, unrenewed] = game.roster.filter((p) => p.positions.GK === 0)
    renewedHigh.baseAttrs = structuredClone(renewedHigh.baseAttrs ?? renewedHigh.attrs)
    for (const key of ALL_ATTRIBUTES) renewedHigh.attrs[key] = attrStorage(key, 85, false)
    const highFair = wageForPlayer(renewedHigh)
    // 模拟按旧版线性 CA 加成提前续约 5 年至 S8 得到的天价合同
    renewedHigh.contract = { clubId: 'player', wage: 5_450, expiresSeason: 8, renewals: 1 }
    renewedLow.contract = { clubId: 'player', wage: 500, expiresSeason: 8, renewals: 1 }
    const unrenewedBefore = unrenewed.contract!.wage

    expect(recalibrateRenewedContractWages(game, YOUTH_WAGE)).toBe(1)
    expect(renewedHigh.contract.wage).toBeLessThan(5_450)
    expect(renewedHigh.contract.wage).toBeGreaterThan(highFair)
    // 只降不升：原本更低的续约合同不会被调高
    expect(renewedLow.contract.wage).toBe(500)
    // 未续约球员完全不动
    expect(unrenewed.contract!.wage).toBe(unrenewedBefore)

    // 通过账本包装函数执行：首次记账、第二次直接跳过幂等
    renewedHigh.contract.wage = 5_450
    const first = recalibrateLegacyRenewalWages(game, 12345)
    expect(first).toEqual({ processed: true, adjusted: 1 })
    expect(game.achievements?.compensations?.[RENEWAL_WAGE_RECALIBRATION_ID]).toBe(12345)
    const recalibratedWage = renewedHigh.contract.wage
    expect(recalibratedWage).toBeLessThan(5_450)

    // 记账后再改动工资，二次调用不会再触发回调
    renewedHigh.contract.wage = 9_999
    expect(recalibrateLegacyRenewalWages(game, 99999)).toEqual({ processed: false, adjusted: 0 })
    expect(renewedHigh.contract.wage).toBe(9_999)
  })

  it('换季大量球员同时合同时到期时，正确触发保底 18 人续约并优先保住最强主力与门将', () => {
    const game = createWorldGame(6108)
    for (const fixture of game.season.fixtures) {
      fixture.played = true
      fixture.score = { home: 1, away: 0 }
    }
    game.season.finished = true
    const currentSeason = game.world!.seasonIndex
    // 全队设置年轻避免触发退役干扰
    for (const player of game.roster) player.age = 22

    // 选出 5 名球员续约至未来，其余 20 名（含所有门将）全部在本季到期
    const gks = game.roster.filter((p) => p.positions.GK > 0)
    const outfield = game.roster.filter((p) => p.positions.GK === 0)
    const safeFive = outfield.slice(0, 5)
    const safeIds = new Set(safeFive.map((p) => p.id))
    for (const player of game.roster) {
      const expiring = !safeIds.has(player.id)
      player.contract = {
        clubId: 'player',
        wage: player.contract?.wage ?? 1_000,
        expiresSeason: expiring ? currentSeason : currentSeason + 3,
        // 本用例测试「未自动续约导致大批合同到期」时的 18 人保底兜底逻辑
        ...(expiring ? { autoRenew: false } : {}),
      }
    }

    // 显式拉高 1 名到期门将和 12 名到期外场的 CA，使保底名单确定可验证
    const topGk = gks[0]!
    for (const key of ALL_ATTRIBUTES) topGk.attrs[key] = attrStorage(key, 82, true)
    const expiringOutfield = outfield.slice(5)
    const strongestTwelve = expiringOutfield.slice(0, 12)
    const weakestExpiring = expiringOutfield.slice(12)
    for (const player of strongestTwelve) {
      for (const key of ALL_ATTRIBUTES) player.attrs[key] = attrStorage(key, 85, false)
    }
    for (const player of weakestExpiring) {
      for (const key of ALL_ATTRIBUTES) player.attrs[key] = attrStorage(key, 20, false)
    }
    const originalIds = new Set(game.roster.map((p) => p.id))
    const expectedProtectedCount = MIN_SQUAD - safeFive.length // 18 - 5 = 13

    const res = advanceWorldSeason(game, Date.now())
    expect(res.ok).toBe(true)

    const retainedOriginals = game.roster.filter((p) => originalIds.has(p.id))
    expect(retainedOriginals.length).toBe(MIN_SQUAD)
    // 最强门将与 12 名最强到期外场均应被保底续约留队（合同延后 2 季）
    const retainedIds = new Set(retainedOriginals.map((p) => p.id))
    expect(retainedIds.has(topGk.id)).toBe(true)
    expect(game.roster.find((p) => p.id === topGk.id)!.contract!.expiresSeason).toBe(currentSeason + 2)
    for (const star of strongestTwelve) {
      expect(retainedIds.has(star.id)).toBe(true)
      expect(game.roster.find((p) => p.id === star.id)!.contract!.expiresSeason).toBe(currentSeason + 2)
    }
    // 超过保底名额的低 CA 到期替补应正常离队进入自由市场
    const leftCount = game.roster.length > 0 ? originalIds.size - retainedOriginals.length : 0
    expect(leftCount).toBe(originalIds.size - MIN_SQUAD)
    expect(retainedOriginals.filter((p) => !safeIds.has(p.id)).length).toBe(expectedProtectedCount)
    // 确认留队的到期球员 CA 高于离队的非门将到期球员
    const minRetainedExpiringCa = Math.min(
      ...strongestTwelve.map((p) => caOf(p.attrs, false)),
    )
    for (const dropped of weakestExpiring) {
      expect(retainedIds.has(dropped.id)).toBe(false)
      expect(caOf(dropped.attrs, false)).toBeLessThan(minRetainedExpiringCa)
    }
  })
})
