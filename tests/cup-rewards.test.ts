import { describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { startTraining } from '../src/game/actions.ts'
import { applyCupCeilingReward, cupCeilingBonus, effectiveClubCeilings, ensureCupCeilingClaims, CUP_CEILING_BONUS } from '../src/game/cup-rewards.ts'
import { applyGains } from '../src/game/ca.ts'
import { simulateAITrainingRound } from '../src/game/ai-training.ts'
import { bestMarketValue, playerMarketValue } from '../src/game/market.ts'
import { attrHardLimit, CA_MAX, mainAttrsFor } from '../src/game/rating.ts'
import type { TrophyRecord } from '../src/game/types.ts'
import { createPlayerFromSeed, seedById } from '../src/game/data/players.ts'

function mainCeilings(game: ReturnType<typeof createInitialGame>) {
  const bonus = cupCeilingBonus(game)
  return game.roster.map((player) => mainAttrsFor(player.positions.GK > 0).map((key) => effectiveClubCeilings(player, bonus)[key]))
}

describe('杯赛冠军俱乐部上限奖励', () => {
  it('奖杯上限按最高档唯一生效（社区 +100 / 联盟 +150 / 冠军 +200 / 星联 +250，不叠加），传奇杯不给上限', () => {
    const game = createInitialGame(71)
    const before = mainCeilings(game)
    expect(applyCupCeilingReward(game, 'community')).toBe(100)
    expect(cupCeilingBonus(game)).toBe(100)
    expect(applyCupCeilingReward(game, 'league')).toBe(150)
    expect(cupCeilingBonus(game)).toBe(150)
    expect(applyCupCeilingReward(game, 'champions')).toBe(200)
    expect(applyCupCeilingReward(game, 'champions')).toBe(0)
    expect(cupCeilingBonus(game)).toBe(200)
    // 已有更高档后，再拿更低档或传奇杯不再提升上限
    expect(applyCupCeilingReward(game, 'cross')).toBe(250)
    expect(cupCeilingBonus(game)).toBe(250)
    expect(applyCupCeilingReward(game, 'legend')).toBe(0)
    expect(applyCupCeilingReward(game, 'promotion')).toBe(0)
    expect(applyCupCeilingReward(game, 'd1-promotion')).toBe(0)
    expect(cupCeilingBonus(game)).toBe(250)
    const after = mainCeilings(game)
    for (let p = 0; p < after.length; p++) {
      for (let a = 0; a < after[p].length; a++) {
        expect(after[p][a] - before[p][a]).toBeCloseTo(250, 5)
      }
    }
    expect(CUP_CEILING_BONUS).toEqual({ community: 100, league: 150, champions: 200, cross: 250, legend: 0, promotion: 0, 'd1-promotion': 0 })

    // 先拿星联杯 (+250) 再拿社区杯 (+100)：社区杯返回 0 且总上限保持 250
    const rev = createInitialGame(711)
    expect(applyCupCeilingReward(rev, 'cross')).toBe(250)
    expect(applyCupCeilingReward(rev, 'community')).toBe(0)
    expect(cupCeilingBonus(rev)).toBe(250)
  })

  it('上限被硬顶在 2000，不会超过道具硬上限', () => {
    const game = createInitialGame(72)
    for (const player of game.roster) for (const key of mainAttrsFor(player.positions.GK > 0)) player.ceilings[key] = 1950
    applyCupCeilingReward(game, 'champions')
    const bonus = cupCeilingBonus(game)
    for (const player of game.roster) for (const key of mainAttrsFor(player.positions.GK > 0)) {
      const effective = effectiveClubCeilings(player, bonus)[key]
      expect(effective).toBeLessThanOrEqual(attrHardLimit(key, player.positions.GK > 0))
      expect(effective).toBe(2000)
    }
  })

  it('之后加入的球员和进行中的培养也实时吃到奖杯加成', () => {
    const game = createInitialGame(74)
    applyCupCeilingReward(game, 'community')
    const player = game.roster.find((item) => item.positions.GK === 0)!
    const before = player.ceilings.passing
    const rookie = structuredClone(player)
    rookie.id = 'rookie'
    game.roster.push(rookie)
    expect(effectiveClubCeilings(rookie, cupCeilingBonus(game)).passing).toBe(before + 100)
    const started = startTraining(game, player.id, 7)
    expect(started.ok, started.error).toBe(true)
    expect(game.training[player.id].cupCeilingBonus).toBe(100)
    applyCupCeilingReward(game, 'league')
    expect(game.training[player.id].cupCeilingBonus).toBe(150)
  })

  it('旧版直接写入个人上限的奖杯加成会迁移成俱乐部实时加成，不会叠加两次', () => {
    const game = createInitialGame(75)
    const player = createPlayerFromSeed(seedById('p001')!)
    game.roster.push(player)
    const before = player.ceilings.passing
    game.pve!.cupCeilingClaims = { league: true }
    game.pve!.cupCeilingVersion = undefined
    game.pve!.trophies = [{ cupId: 'league', cupName: '联盟杯', seasonIndex: 1, wonAt: 1, finalOpponent: 'x', finalScore: { home: 1, away: 0 } }]
    for (const key of mainAttrsFor(player.positions.GK > 0)) player.ceilings[key] = Math.min(2000, player.ceilings[key] + 150)
    expect(ensureCupCeilingClaims(game)).toBe(true)
    expect(player.ceilings.passing).toBe(before)
    expect(effectiveClubCeilings(player, cupCeilingBonus(game)).passing).toBe(before + 150)
    expect(game.pve!.cupCeilingVersion).toBe(3)
    expect(game.pve!.legacyCupCeilings?.[player.id]).toBeTruthy()
  })

  it('preserves newcomers and unknown personal ceilings during legacy migration', () => {
    const game = createInitialGame(76)
    const newcomer = game.roster.find(item => item.positions.GK === 0)!
    const before = structuredClone(newcomer.ceilings)
    const unknown = structuredClone(newcomer)
    unknown.id = 'unknown'
    unknown.seedId = 'unknown'
    unknown.ceilings.passing = 2000
    game.roster.push(unknown)
    game.pve!.cupCeilingVersion = undefined
    game.pve!.cupCeilingClaims = { league: true }
    expect(ensureCupCeilingClaims(game)).toBe(true)
    expect(newcomer.ceilings).toEqual(before)
    expect(effectiveClubCeilings(newcomer, cupCeilingBonus(game)).passing).toBe(Math.min(2000, before.passing + 150))
    expect(unknown.ceilings.passing).toBe(2000)
    const snapshot = structuredClone(game)
    expect(ensureCupCeilingClaims(game)).toBe(false)
    expect(game).toEqual(snapshot)
  })

  it('repairs version 2 deductions while preserving subsequent breakthroughs', () => {
    const game = createInitialGame(77)
    const player = game.roster.find(item => item.positions.GK === 0)!
    expect(startTraining(game, player.id, 7).ok).toBe(true)
    const session = game.training[player.id]
    const original = structuredClone(player.ceilings)
    const beforeTraining = structuredClone(session.candidate.ceilings)
    game.pve!.cupCeilingVersion = 2
    game.pve!.cupCeilingClaims = { league: true }
    game.pve!.legacyCupCeilings = { [player.id]: original, [`training:${player.id}`]: beforeTraining }
    for (const target of [player, session.candidate]) {
      for (const key of mainAttrsFor(false)) target.ceilings[key] -= 150
      target.ceilings.passing += 100
    }
    expect(ensureCupCeilingClaims(game)).toBe(true)
    expect(player.ceilings.passing).toBeCloseTo(original.passing + 100)
    expect(session.candidate.ceilings.passing).toBeCloseTo(beforeTraining.passing + 100)
    expect(player.ceilings.speed).toBeCloseTo(original.speed)
    expect(ensureCupCeilingClaims(game)).toBe(false)
  })

  it('does not refund later trophies as if version 2 had deducted them', () => {
    const game = createInitialGame(78)
    const player = createPlayerFromSeed(seedById('p001')!)
    game.roster.push(player)
    const personal = structuredClone(player.ceilings)
    const backup = structuredClone(player.ceilings)
    for (const key of mainAttrsFor(false)) backup[key] += 150
    game.pve!.cupCeilingVersion = 2
    game.pve!.cupCeilingClaims = { league: true, champions: true }
    game.pve!.legacyCupCeilings = { [player.id]: backup }
    expect(ensureCupCeilingClaims(game)).toBe(true)
    expect(player.ceilings).toEqual(personal)
    expect(cupCeilingBonus(game)).toBe(200)
    expect(effectiveClubCeilings(player, 200).passing).toBe(personal.passing + 200)
    expect(ensureCupCeilingClaims(game)).toBe(false)
  })

  it('旧存档已有奖杯时补发对应俱乐部上限', () => {
    const game = createInitialGame(73)
    game.pve!.trophies = [{ cupId: 'league', cupName: '联盟杯', seasonIndex: 1, wonAt: 1, finalOpponent: 'x', finalScore: { home: 1, away: 0 } } as TrophyRecord]
    const before = game.roster[0].ceilings.passing
    expect(ensureCupCeilingClaims(game)).toBe(true)
    expect(game.roster[0].ceilings.passing).toBe(before)
    expect(effectiveClubCeilings(game.roster[0], cupCeilingBonus(game)).passing).toBe(before + 150)
    expect(game.pve!.cupCeilingClaims?.league).toBe(true)
    expect(ensureCupCeilingClaims(game)).toBe(false)
  })

  it('获得奖杯上限加成后，applyGains 与真实培养能够突破 1500 最高达 2000，且估值保持合法', () => {
    const baseGame = createInitialGame(79)
    const player = structuredClone(baseGame.roster.find((item) => item.positions.GK === 0)!)
    const baseVal = bestMarketValue({ cards: [] }, player)
    expect(baseVal).toBeGreaterThan(0)
    // 模拟 1485 顶格主属性 + 星联杯 +250 奖杯上限 = 1735
    player.ceilings.shooting = 1485
    const boostedCeilings = effectiveClubCeilings(player, 250)
    expect(boostedCeilings.shooting).toBe(1735)

    const before = { ...player.attrs, shooting: 1450 }
    const gained = applyGains(before, boostedCeilings, CA_MAX, { shooting: 350 }, false)
    expect(gained.attrs.shooting).toBe(1735)
    expect(gained.cappedByCeiling).toBe(true)

    // 即使单项突破 1500（1501..2000），估值仍按原始属性正常返回而非判非法变 0
    const trained = { ...player, attrs: gained.attrs }
    expect(playerMarketValue(trained)).toBeGreaterThan(0)
    expect(bestMarketValue({ cards: [] }, trained)).toBe(baseVal)

    // 端到端完整培养（满设施 + 奖杯上限 +450）能实际练出 > 1500 的主属性
    const elite = structuredClone(player)
    for (const key of mainAttrsFor(false)) {
      elite.baseAttrs[key] = 1150
      elite.attrs[key] = 1150
      elite.ceilings[key] = 1485
    }
    const maxFacilities = { stadium: 25, academy: 25, medical: 25, shop: 25, sponsor: 25, psychology: 25, tactics: 25 }
    const afterTrain = simulateAITrainingRound(elite, 9001, maxFacilities, 1, 450)
    const maxTrained = Math.max(...mainAttrsFor(false).map((key) => afterTrain.attrs[key]))
    expect(maxTrained).toBeGreaterThan(1500)
    expect(maxTrained).toBeLessThanOrEqual(2000)
  })
})
