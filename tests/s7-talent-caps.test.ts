import { describe, expect, it } from 'vitest'
import { ALL_ATTRIBUTES, GK_ATTRIBUTES, type AttrKey, type Attributes, type Player } from '../src/game/types.ts'
import type { TalentGrant, TalentReward } from '../src/game/talent-types.ts'
import { applyTalentGrant, fitTalentRewards } from '../src/game/talent-caps.ts'
import { personalHiddenCeilingsOf } from '../src/game/hidden-ceilings.ts'
import { caCeilingOf, costAttrs } from '../src/game/ca.ts'
import { basePeakHiddenAttr, isMainAttr, playerEmbeddedCeilingBonus } from '../src/game/scale.ts'

const GK_ATTR_SET = new Set<string>(GK_ATTRIBUTES)

function buildAttributes(mainValue: number, hiddenValue: number, gk: boolean): Attributes {
  const attrs = {} as Attributes
  for (const key of ALL_ATTRIBUTES) {
    if (isMainAttr(key, gk)) attrs[key] = mainValue
    else if (!gk && GK_ATTR_SET.has(key)) attrs[key] = 0
    else attrs[key] = hiddenValue
  }
  return attrs
}

type PlayerOptions = {
  gk?: boolean
  main?: number | Partial<Record<AttrKey, number>>
  hidden?: number | Partial<Record<AttrKey, number>>
  baseHidden?: number
  style?: string
  youthOrigin?: Player['youthOrigin']
  attrBreakthroughBonus?: Player['attrBreakthroughBonus']
}

function makePlayer(options: PlayerOptions = {}): Player {
  const gk = Boolean(options.gk)
  const mainDefault = typeof options.main === 'number' ? options.main : 1000
  const hiddenDefault = typeof options.hidden === 'number' ? options.hidden : 32
  const ceilings = buildAttributes(mainDefault, hiddenDefault, gk)
  if (options.main && typeof options.main === 'object') Object.assign(ceilings, options.main)
  if (options.hidden && typeof options.hidden === 'object') Object.assign(ceilings, options.hidden)
  const attrs = buildAttributes(600, 10, gk)
  const baseAttrs = buildAttributes(600, options.baseHidden ?? 20, gk)
  const positions = gk
    ? { GK: 100, CB: 0, W: 0, CM: 0, ST: 0 }
    : { GK: 0, CB: 0, W: 0, CM: 100, ST: 0 }
  const player = {
    id: 'talent-test',
    seedId: '',
    name: 'Talent Test',
    enName: '',
    country: '',
    era: '',
    number: 9,
    foot: 'R',
    height: 180,
    attrs,
    ceilings,
    pa: 2000,
    positions,
    personality: { professionalism: 50, ambition: 50, adaptability: 50 },
    traitId: 'none',
    style: options.style ?? 'cm_engine',
    skills: [],
    version: 0,
    baseAttrs,
    basePositions: { ...positions },
    basePersonality: { professionalism: 50, ambition: 50, adaptability: 50 },
    condition: 100,
    energy: 100,
    ...(options.youthOrigin ? { youthOrigin: options.youthOrigin } : {}),
    ...(options.attrBreakthroughBonus ? { attrBreakthroughBonus: options.attrBreakthroughBonus } : {}),
  }
  return player as unknown as Player
}

function grant(overrides: Partial<TalentGrant> = {}): TalentGrant {
  return {
    id: 'grant-1',
    name: '天生射手',
    matchId: 'match-1',
    seasonIndex: 7,
    at: 1_000,
    main: {},
    hidden: {},
    ...overrides,
  }
}

function basePeakCa(player: Player, mainDeltas: Partial<Record<AttrKey, number>> = {}): number {
  const caps = { ...player.ceilings } as Attributes
  for (const [key, value] of Object.entries(mainDeltas) as [AttrKey, number][]) {
    caps[key] = (caps[key] ?? 0) + value
  }
  for (const key of costAttrs(false)) {
    if (!isMainAttr(key, false)) caps[key] = basePeakHiddenAttr(player, key)
  }
  return caCeilingOf(caps, false)
}

describe('S7 talent caps and budgets', () => {
  it('applies section 4 per-person main and hidden budgets for 1-4 talents', () => {
    const low = makePlayer({ main: 800, hidden: 25 })
    const one = fitTalentRewards(low, [{ main: { shooting: 400 }, hidden: { offBall: 8 } }])
    expect(one).toEqual([{ main: { shooting: 300 }, hidden: { offBall: 5 } }])

    const two = fitTalentRewards(low, [
      { main: { shooting: 200 }, hidden: { offBall: 4 } },
      { main: { passing: 220 }, hidden: { vision: 3 } },
    ])
    expect(two).toEqual([
      { main: { shooting: 200 }, hidden: { offBall: 4 } },
      { main: { passing: 220 }, hidden: { vision: 3 } },
    ])

    const three = fitTalentRewards(low, [
      { main: { shooting: 200 }, hidden: { offBall: 3 } },
      { main: { passing: 200 }, hidden: { vision: 3 } },
      { main: { dribbling: 200 }, hidden: { decisions: 3 } },
    ])
    expect(three).toEqual([
      { main: { shooting: 200 }, hidden: { offBall: 3 } },
      { main: { passing: 200 }, hidden: { vision: 3 } },
      { main: { dribbling: 100 }, hidden: { decisions: 3 } },
    ])

    const four = fitTalentRewards(low, [
      { main: { shooting: 150 }, hidden: { offBall: 2.5 } },
      { main: { passing: 150 }, hidden: { vision: 2.5 } },
      { main: { dribbling: 150 }, hidden: { decisions: 2.5 } },
      { main: { tackling: 150 }, hidden: { teamwork: 2.5 } },
    ])
    expect(four).toEqual([
      { main: { shooting: 150 }, hidden: { offBall: 2.5 } },
      { main: { passing: 150 }, hidden: { vision: 2.5 } },
      { main: { dribbling: 150 }, hidden: { decisions: 2.5 } },
      { main: { tackling: 150 }, hidden: { teamwork: 2.5 } },
    ])
  })

  it('enforces cumulative per-attribute caps and returns empty deltas when no space remains', () => {
    const player = makePlayer({ main: 800, hidden: 25 })
    const fitted = fitTalentRewards(player, [
      { main: { shooting: 250 }, hidden: { offBall: 5 } },
      { main: { shooting: 250 }, hidden: { offBall: 5 } },
    ])
    expect(fitted).toEqual([
      { main: { shooting: 250 }, hidden: { offBall: 5 } },
      { main: { shooting: 50 }, hidden: {} },
    ])

    const full = makePlayer({ main: { shooting: 1500, passing: 1500, dribbling: 1500, tackling: 1500, strength: 1500, speed: 1500, acceleration: 1500 }, hidden: 40 })
    const empty = fitTalentRewards(full, [
      { main: { shooting: 100 }, hidden: { offBall: 3 } },
      { main: { passing: 100 }, hidden: { vision: 3 } },
    ])
    expect(empty).toEqual([
      { main: {}, hidden: {} },
      { main: {}, hidden: {} },
    ])
    expect(empty).toHaveLength(2)
  })

  it('clips hidden rewards to the personal hidden ceiling of 40 and keeps 0.1 precision', () => {
    const player = makePlayer({ main: 900, hidden: { offBall: 39, vision: 30 } })
    const fitted = fitTalentRewards(player, [{ main: {}, hidden: { offBall: 3, vision: 1.28 } }])
    expect(fitted).toEqual([{ main: {}, hidden: { offBall: 1, vision: 1.2 } }])

    const g = grant({ main: {}, hidden: fitted[0].hidden })
    expect(applyTalentGrant(player, g)).toBe(true)
    const hidden = personalHiddenCeilingsOf(player)
    expect(hidden.offBall).toBe(40)
    expect(hidden.vision).toBe(31.2)
  })

  it('respects native main ceilings and preserves embedded breakthrough accounting', () => {
    const player = makePlayer({
      main: { shooting: 1500, passing: 1000, dribbling: 1000, tackling: 1000, strength: 1000, speed: 1000, acceleration: 1000 },
      hidden: 30,
      attrBreakthroughBonus: { shooting: 100 },
    })
    const fitted = fitTalentRewards(player, [{ main: { shooting: 200 }, hidden: {} }])
    expect(fitted).toEqual([{ main: { shooting: 100 }, hidden: {} }])
    expect(applyTalentGrant(player, grant({ main: fitted[0].main }))).toBe(true)
    expect(player.ceilings.shooting).toBe(1600)
    expect(playerEmbeddedCeilingBonus(player, 'shooting', player.ceilings.shooting)).toBe(100)
  })

  it('accepts the design shooter example and clips combined rewards to the 1310 base reference', () => {
    const shooter = makePlayer({
      main: { shooting: 1080, passing: 1200, dribbling: 1200, tackling: 1200, strength: 1200, speed: 1200, acceleration: 1200 },
      hidden: { offBall: 33, anticipation: 32, decisions: 32, teamwork: 32, vision: 32, firstTouch: 32, heading: 32, defPos: 32, composure: 32, agility: 32, endurance: 32 },
    })
    const fitted = fitTalentRewards(shooter, [{ main: { shooting: 250 }, hidden: { offBall: 3 } }])
    expect(fitted).toEqual([{ main: { shooting: 250 }, hidden: { offBall: 3 } }])
    expect(applyTalentGrant(shooter, grant({ main: fitted[0].main, hidden: fitted[0].hidden }))).toBe(true)
    expect(shooter.ceilings.shooting).toBe(1330)
    const hidden = personalHiddenCeilingsOf(shooter)
    expect(hidden.offBall).toBe(36)
    expect(caCeilingOf({ ...shooter.ceilings, ...hidden }, false)).toBeCloseTo(1419.05, 1)

    const combined = makePlayer({
      main: { shooting: 1330, passing: 1200, dribbling: 1200, tackling: 1200, strength: 1200, speed: 1200, acceleration: 1200 },
      hidden: { offBall: 36, anticipation: 32, decisions: 32, teamwork: 32, vision: 32, firstTouch: 32, heading: 32, defPos: 32, composure: 32, agility: 32, endurance: 32 },
    })
    const fittedCombined = fitTalentRewards(combined, [
      { main: { passing: 75 }, hidden: {} },
      { main: { speed: 75 }, hidden: {} },
    ])
    expect(fittedCombined).toHaveLength(2)
    expect(fittedCombined[0]).toEqual({ main: { passing: 75 }, hidden: {} })
    expect(fittedCombined[1].main.speed).toBeGreaterThan(0)
    expect(fittedCombined[1].main.speed).toBeLessThan(75)
    const mainAdds: Partial<Record<AttrKey, number>> = {}
    for (const reward of fittedCombined) {
      for (const [key, value] of Object.entries(reward.main) as [AttrKey, number][]) {
        mainAdds[key] = (mainAdds[key] ?? 0) + value
      }
    }
    expect(basePeakCa(combined, mainAdds)).toBeLessThanOrEqual(1310 + 1e-6)
  })

  it('returns empty rewards for goalkeepers and rejects goalkeeper grants', () => {
    const keeper = makePlayer({ gk: true, main: 1000, hidden: 32 })
    const ceilingsBefore = { ...keeper.ceilings }
    const fitted = fitTalentRewards(keeper, [
      { main: { reflexes: 200 }, hidden: { anticipation: 3 } },
      { main: { handling: 100 }, hidden: { defPos: 2 } },
    ])
    expect(fitted).toEqual([
      { main: {}, hidden: {} },
      { main: {}, hidden: {} },
    ])
    expect(applyTalentGrant(keeper, grant({ main: { reflexes: 200 }, hidden: { anticipation: 3 } }))).toBe(false)
    expect(keeper.ceilings).toEqual(ceilingsBefore)
    expect(keeper.talentGrants ?? []).toEqual([])
  })

  it('applies grants idempotently, mutates only main ceilings and records hidden for late application', () => {
    const player = makePlayer({ main: 1000, hidden: 30 })
    const hiddenCeilingsBefore = Object.fromEntries(
      ALL_ATTRIBUTES.filter((key) => !isMainAttr(key, false)).map((key) => [key, player.ceilings[key]]),
    )
    const g = grant({ main: { shooting: 100 }, hidden: { offBall: 2 } })
    expect(applyTalentGrant(player, g)).toBe(true)
    expect(player.ceilings.shooting).toBe(1100)
    expect(player.ceilings.offBall).toBe(30)
    expect(Object.fromEntries(
      ALL_ATTRIBUTES.filter((key) => !isMainAttr(key, false)).map((key) => [key, player.ceilings[key]]),
    )).toEqual(hiddenCeilingsBefore)
    expect(player.talentGrants).toEqual([g])
    expect(personalHiddenCeilingsOf(player).offBall).toBe(32)

    const ceilingsAfterFirst = { ...player.ceilings }
    expect(applyTalentGrant(player, g)).toBe(false)
    expect(player.ceilings).toEqual(ceilingsAfterFirst)
    expect(player.talentGrants).toHaveLength(1)
  })

  it('keeps the hidden baseline stable when main grants change inferred tier, then adds hidden deltas after regional', () => {
    const player = makePlayer({
      main: 1050,
      hidden: 20,
      style: 'cm_engine',
      youthOrigin: { club: 'test', enrolledAt: 0, transferAfter: 0, scoutRegion: 'south_america' },
    })
    const baseline = personalHiddenCeilingsOf(player)
    expect(applyTalentGrant(player, grant({ id: 'tier-main', main: { shooting: 150, passing: 150 }, hidden: {} }))).toBe(true)
    expect(player.ceilings.shooting).toBe(1200)
    expect(player.ceilings.passing).toBe(1200)
    expect(personalHiddenCeilingsOf(player)).toEqual(baseline)

    expect(applyTalentGrant(player, grant({ id: 'hidden-only', main: {}, hidden: { offBall: 3 } }))).toBe(true)
    const afterHidden = personalHiddenCeilingsOf(player)
    const expectedOffBall = Math.min(40, Math.round(((baseline.offBall ?? 0) + 3) * 10) / 10)
    expect(afterHidden.offBall).toBe(expectedOffBall)
    for (const key of Object.keys(baseline) as AttrKey[]) {
      if (key === 'offBall') continue
      expect(afterHidden[key]).toBe(baseline[key])
    }
  })
})
