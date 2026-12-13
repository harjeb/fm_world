import { describe, expect, it } from 'vitest'
import { createPlayerFromSeed, LEGACY_PLAYER_COUNT, PLAYER_SEEDS } from '../src/game/data/players.ts'
import { FM_LEGEND_STARS } from '../src/game/data/fm-legend-stars.ts'
import { FM_LEGEND_PROFILES, fmLegendProfileFor } from '../src/game/data/fm-legend-profiles.generated.ts'
import { TRAITS } from '../src/game/data/skills.ts'
import { STAR_TRAITS } from '../src/game/data/star-traits.generated.ts'
import { FM27_STAR_TRAITS } from '../src/game/data/star-traits-fm27.generated.ts'
import { FM_LEGEND_STAR_TRAITS } from '../src/game/data/star-traits-fm-legends.generated.ts'
import { starTraitOf } from '../src/game/data/star-traits.ts'
import { TSUBASA_TRAITS } from '../src/game/data/tsubasa-specials.ts'
import { isOnMarketToday, starMarketDays } from '../src/game/market-window.ts'
import { marketDayOf } from '../src/game/free-market.ts'
import { createOwnerlessWorld, reconcileWorldStars } from '../src/game/world.ts'
import { caCeilingOf, caOf } from '../src/game/ca.ts'
import { DETAILED_POSITIONS } from '../src/game/detailed-positions.ts'
import { personalHiddenCeilingsOf } from '../src/game/hidden-ceilings.ts'
import { hashString } from '../src/game/rng.ts'
import { ALL_ATTRIBUTES, GK_ATTRIBUTES } from '../src/game/types.ts'
import {
  HIDDEN_ATTR_CEILING_MIN,
  HIDDEN_ATTR_HARD_MAX,
  MAIN_FIELD_ATTRS,
  MAIN_GK_ATTRS,
  isMainAttr,
  mainAttrsFor,
} from '../src/game/scale.ts'

const idOf = (n: number) => `p${n}`
const legendSeeds = () => PLAYER_SEEDS.filter(s => s.source === 'fm_legends')
const expectedStartingAge = (id: string) => 16 + hashString(id) % 11

describe('FMPT Legends star expansion (p701-p1000)', () => {
  it('appends 300 distinct FM legends across all 13 PES positions with valid identities and zero collisions', () => {
    expect(LEGACY_PLAYER_COUNT).toBe(500)
    expect(FM_LEGEND_STARS).toHaveLength(300)
    expect(PLAYER_SEEDS).toHaveLength(1000)
    expect(legendSeeds().map(s => s.id)).toEqual(Array.from({ length: 300 }, (_, i) => idOf(701 + i)))
    expect(new Set(PLAYER_SEEDS.map(s => s.name)).size).toBe(1000)
    expect(new Set(PLAYER_SEEDS.map(s => s.enName)).size).toBe(1000)

    const normalize = (name: string) => name.normalize('NFKD').toLowerCase().replace(/[^\p{Letter}\p{Number}]/gu, '')
    const previousNames = new Set(PLAYER_SEEDS.slice(0, 700).map(seed => normalize(seed.enName)))
    expect(new Set(legendSeeds().map(seed => normalize(seed.enName))).size).toBe(300)
    expect(legendSeeds().filter(seed => previousNames.has(normalize(seed.enName)))).toEqual([])

    const coveredPrimary = new Set(FM_LEGEND_STARS.map(s => s.positions[0]))
    expect(coveredPrimary.size).toBe(DETAILED_POSITIONS.length)

    for (const star of FM_LEGEND_STARS) {
      expect(star.name, star.id).toMatch(/^[一-龥·-]+$/)
      expect(star.country, star.id).toMatch(/^[一-龥]+$/)
      expect(star.era, star.id).toMatch(/^\d{4}s$/)
      expect([3, 4, 5]).toContain(star.tier)
      expect(star.height, star.id).toBeGreaterThanOrEqual(163)
      expect(star.height, star.id).toBeLessThanOrEqual(202)
    }

    expect(FM_LEGEND_STARS.find(s => s.enName === 'Diego Maradona')?.foot).toBe('L')
    expect(FM_LEGEND_STARS.find(s => s.enName === 'Ferenc Puskás')?.foot).toBe('L')
    expect(FM_LEGEND_STARS.find(s => s.enName === 'Ruud Gullit')?.foot).toBe('R')
  })

  it('backs every legend with FM database profiles, realistic CA/PA/ceilings, and personal hidden ceilings', () => {
    expect(Object.keys(FM_LEGEND_PROFILES)).toHaveLength(300)
    const roles = new Map(FM_LEGEND_STARS.map(s => [s.enName, s.positions]))

    for (const seed of legendSeeds()) {
      const profile = fmLegendProfileFor(seed.enName)
      expect(profile, seed.enName).toBeDefined()
      const gk = seed.pos === 'GK'
      const player = createPlayerFromSeed(seed)
      expect(player.starKey).toBe(seed.id)
      expect(player.age, seed.enName).toBe(expectedStartingAge(seed.id))
      expect(player.positionProfile?.primary).toBe(roles.get(seed.enName)![0])
      for (const pos of roles.get(seed.enName)!) {
        expect(player.baseDetailedPositions?.[pos], `${seed.enName} ${pos}`).toBeGreaterThanOrEqual(80)
      }

      const ca = caOf(player.attrs, gk)
      expect(ca, seed.enName).toBeGreaterThanOrEqual(200)
      expect(ca, seed.enName).toBeLessThanOrEqual(300)
      expect(ca, seed.enName).toBeLessThanOrEqual(player.pa + 1e-6)
      expect(player.pa, seed.enName).toBeLessThanOrEqual(caCeilingOf(player.ceilings, gk) + 1e-6)
      if (!gk) {
        for (const key of mainAttrsFor(false)) {
          expect(player.ceilings[key], `${seed.enName} ${key}`).toBeLessThan(1500)
        }
      }

      const hiddenCaps = personalHiddenCeilingsOf(player)
      for (const key of ALL_ATTRIBUTES) {
        if (isMainAttr(key, gk)) continue
        if (!gk && (GK_ATTRIBUTES as readonly string[]).includes(key)) {
          expect(hiddenCaps[key]).toBe(0)
        } else {
          expect(hiddenCaps[key], `${seed.enName} ${key}`).toBeGreaterThanOrEqual(HIDDEN_ATTR_CEILING_MIN)
          expect(hiddenCaps[key], `${seed.enName} ${key}`).toBeLessThanOrEqual(HIDDEN_ATTR_HARD_MAX)
        }
      }
    }

    const platini = createPlayerFromSeed(legendSeeds().find(s => s.enName === 'Michel Platini')!)
    const scirea = createPlayerFromSeed(legendSeeds().find(s => s.enName === 'Gaetano Scirea')!)
    const yashin = createPlayerFromSeed(legendSeeds().find(s => s.enName === 'Lev Yashin')!)
    const pele = createPlayerFromSeed(legendSeeds().find(s => s.enName === 'Pelé')!)
    expect(platini.ceilings.passing).toBeGreaterThan(platini.ceilings.tackling + 150)
    expect(scirea.ceilings.tackling).toBeGreaterThan(scirea.ceilings.shooting + 150)
    expect(yashin.ceilings.reflexes).toBeGreaterThan(yashin.ceilings.passing + 150)
    expect(pele.ceilings.shooting).toBeGreaterThan(pele.ceilings.tackling + 250)
  })

  it('assigns 300 distinct Chinese star traits with zero overlap across all 1000 stars, generic, and Tsubasa traits', () => {
    expect(Object.keys(FM_LEGEND_STAR_TRAITS)).toHaveLength(300)
    const genericNames = new Set(Object.values(TRAITS).map(t => t.name))
    const tsubasaNames = new Set(Object.values(TSUBASA_TRAITS).map(t => t.name))
    const all1000Traits = [
      ...Object.values(STAR_TRAITS),
      ...Object.values(FM27_STAR_TRAITS),
      ...Object.values(FM_LEGEND_STAR_TRAITS),
    ]
    expect(all1000Traits).toHaveLength(1000)
    expect(new Set(all1000Traits.map(t => t.name)).size).toBe(1000)
    expect(new Set(all1000Traits.map(({ name: _n, ...eff }) => JSON.stringify(eff))).size).toBe(1000)

    const unconditional = new Set(['goalRecover', 'secondWind', 'hotStreak', 'injury', 'card', 'skillBoost', 'onside'])
    for (const seed of legendSeeds()) {
      const trait = starTraitOf(`star_${seed.id}`)
      expect(trait, seed.enName).toBeDefined()
      expect(FM_LEGEND_STAR_TRAITS[`star_${seed.id}`]).toEqual(trait)
      expect(trait!.name).toMatch(/^[一-龥]+$/)
      expect(genericNames.has(trait!.name)).toBe(false)
      expect(tsubasaNames.has(trait!.name)).toBe(false)
      for (const word of ['长传', '任意球', '传中', '门前', '禁区', '单刀', '后场']) {
        expect(trait!.name.split(word).length - 1, trait!.name).toBeLessThanOrEqual(1)
      }
      if (trait!.kind === 'attr') {
        const allowed: readonly string[] = seed.pos === 'GK' ? MAIN_GK_ATTRS : MAIN_FIELD_ATTRS
        expect(allowed).toContain(trait!.attr)
      }
      if (unconditional.has(trait!.kind)) expect(trait!.when).toBe('any')
    }
  })

  it('places all 300 legends in regular market rotation and injects them once into existing worlds', () => {
    const setup = createOwnerlessWorld(37, Date.UTC(2026, 11, 6, 6))
    const legendIds = new Set(legendSeeds().map(s => s.id))
    const inMarket = setup.freeStars.filter(p => legendIds.has(p.id))
    expect(inMarket).toHaveLength(300)
    expect(inMarket.map(p => [p.age, setup.world.starAges[p.id]])).toEqual(
      inMarket.map(p => [expectedStartingAge(p.id), expectedStartingAge(p.id)]),
    )
    expect(inMarket.every(p => !p.releasedToMarket && (starMarketDays(p)?.length ?? 0) >= 4)).toBe(true)
    expect(setup.world.clubs.every(club => club.starPlayerIds.every(id => !legendIds.has(id)))).toBe(true)
    expect(setup.reserveStars.some(p => legendIds.has(p.id))).toBe(false)

    const setup2 = createOwnerlessWorld(42, Date.UTC(2026, 11, 6, 6))
    const oldMarket = setup2.freeStars.filter(p => !legendIds.has(p.id))
    const reserve = setup2.reserveStars.slice()
    const world = setup2.world
    for (const id of legendIds) delete world.starAges[id]
    const reborn = createPlayerFromSeed(legendSeeds()[0])
    reborn.id = `regen-${reborn.id}-2`
    reborn.generation = 1
    const input = { world, marketPool: oldMarket.slice(), reserveStars: reserve, humanRosters: [[reborn]], allowUnloadedClubStars: true }
    const before = structuredClone([oldMarket, reserve])
    const first = reconcileWorldStars(input)
    expect(first.totalSeeds).toBe(1000)
    expect(first.totalPresent).toBe(1000)
    expect(first.recoveredStars).toBe(299)
    expect(input.marketPool.slice(0, oldMarket.length)).toEqual(before[0])
    expect(reserve).toEqual(before[1])
    expect(input.marketPool.filter(p => p.starKey && legendIds.has(p.starKey))).toHaveLength(299)
    expect(input.marketPool.some(p => p.starKey === reborn.starKey)).toBe(false)
    expect(reconcileWorldStars(input).recoveredStars).toBe(0)
  })

  it('defers newly injected legends until the next 22:30 refresh when newStarAvailableDay is set', () => {
    const before2230 = Date.parse('2026-12-13T18:30:00+08:00')
    const at2230 = Date.parse('2026-12-13T22:30:00+08:00')
    const setup = createOwnerlessWorld(77, before2230)
    const legendIds = new Set(legendSeeds().map(s => s.id))
    const marketPool = setup.freeStars.filter(p => !legendIds.has(p.id))
    const reserve = setup.reserveStars.slice()
    const world = setup.world
    for (const id of legendIds) delete world.starAges[id]
    const anchor = { world, createdAt: before2230 }
    const today = marketDayOf(anchor, before2230)
    const nextRefreshDay = today + 1
    expect(marketDayOf(anchor, at2230)).toBe(nextRefreshDay)

    const audit = reconcileWorldStars({
      world,
      marketPool,
      reserveStars: reserve,
      allowUnloadedClubStars: true,
      newStarAvailableDay: nextRefreshDay,
    })
    expect(audit.recoveredStars).toBe(300)
    const injected = marketPool.filter(p => legendIds.has(p.id))
    expect(injected).toHaveLength(300)
    expect(injected.every(p => p.marketAvailableDay === nextRefreshDay)).toBe(true)
    // 22:30 刷新前：300 名新球星全部不可见
    expect(injected.filter(p => isOnMarketToday(anchor, p, before2230))).toHaveLength(0)
    // 到达 22:30 后：按 28 天轮换自动上线首批部分球星（而非全量一次放出）
    const liveAt2230 = injected.filter(p => isOnMarketToday(anchor, p, at2230))
    expect(liveAt2230.length).toBeGreaterThan(20)
    expect(liveAt2230.length).toBeLessThan(100)
  })
})
