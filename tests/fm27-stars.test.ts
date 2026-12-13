import { describe, expect, it } from 'vitest'
import { createPlayerFromSeed, LEGACY_PLAYER_COUNT, PLAYER_SEEDS } from '../src/game/data/players.ts'
import { FM27_STARS } from '../src/game/data/fm27-stars.ts'
import { starTraitOf } from '../src/game/data/star-traits.ts'
import { STAR_TRAITS } from '../src/game/data/star-traits.generated.ts'
import { FM27_STAR_TRAITS } from '../src/game/data/star-traits-fm27.generated.ts'
import { starMarketDays } from '../src/game/market-window.ts'
import { createOwnerlessWorld, reconcileWorldStars } from '../src/game/world.ts'
import { caOf, costAttrs } from '../src/game/ca.ts'
import { hashString } from '../src/game/rng.ts'
import { isMainAttr } from '../src/game/scale.ts'

const idOf = (n: number) => `p${n}`
const newSeeds = () => PLAYER_SEEDS.filter(s => s.source === 'fm27')
const expectedStartingAge = (id: string) => 16 + hashString(id) % 11

describe('FM27 star expansion', () => {
  it('appends exactly 200 distinct real stars with native roles and balanced base CA', () => {
    expect(LEGACY_PLAYER_COUNT).toBe(500)
    expect(newSeeds().map(s => s.id)).toEqual(Array.from({ length: 200 }, (_, i) => idOf(501 + i)))
    expect(new Set(PLAYER_SEEDS.map(s => s.name)).size).toBe(1000)
    expect(new Set(PLAYER_SEEDS.map(s => s.enName)).size).toBe(1000)
    expect(new Set(FM27_STARS.map(s => s.enName)).size).toBe(200)
    const normalize = (name: string) => name.normalize('NFKD').toLowerCase().replace(/[^\p{Letter}\p{Number}]/gu, '')
    const legacyNames = new Set(PLAYER_SEEDS.slice(0, LEGACY_PLAYER_COUNT).map(seed => normalize(seed.enName)))
    expect(new Set(newSeeds().map(seed => normalize(seed.enName))).size).toBe(200)
    expect(newSeeds().filter(seed => legacyNames.has(normalize(seed.enName)))).toEqual([])
    const roles = new Map(FM27_STARS.map(s => [s.enName, s.positions[0]]))
    for (const seed of newSeeds()) {
      const player = createPlayerFromSeed(seed)
      expect(player.starKey).toBe(seed.id)
      expect(player.age, seed.enName).toBe(expectedStartingAge(seed.id))
      expect(player.positionProfile?.primary).toBe(roles.get(seed.enName))
      const ca = caOf(player.attrs, player.positions.GK > 0)
      expect(ca).toBeGreaterThanOrEqual(202.5)
      expect(ca).toBeLessThanOrEqual(297.5)
      expect(starTraitOf(player.traitId), player.enName).toBeDefined()
    }
  })

  it('adds distinct new traits without changing the legacy lookup', () => {
    const traits = [...Object.values(STAR_TRAITS), ...Object.values(FM27_STAR_TRAITS)]
    expect(Object.keys(FM27_STAR_TRAITS)).toHaveLength(200)
    expect(new Set(traits.map(t => t.name)).size).toBe(700)
    expect(new Set(traits.map(({ name: _name, ...effect }) => JSON.stringify(effect))).size).toBe(700)
  })

  it('brings the mean untrained CA to 250 by lifting only the lower end', () => {
    let totalCa = 0
    let unchangedHighCa = 0
    const seeds = newSeeds()
    for (const seed of seeds) {
      const { attrs: original, baseAttrs: originalBase, ...originalProfile } = createPlayerFromSeed({ ...seed, source: undefined })
      const { attrs, baseAttrs, ...profile } = createPlayerFromSeed(seed)
      const gk = profile.positions.GK > 0
      expect(profile, seed.enName).toEqual(originalProfile)
      expect(baseAttrs).toEqual(attrs)
      for (const key of costAttrs(gk).filter(key => !isMainAttr(key, gk))) {
        expect(attrs[key]).toBe(original[key])
        expect(baseAttrs[key]).toBe(originalBase[key])
      }
      const previousTarget = caOf(originalBase, gk) + 10
      const ca = caOf(baseAttrs, gk)
      if (previousTarget >= 250) {
        expect(ca, seed.enName).toBeCloseTo(previousTarget, 1)
        unchangedHighCa++
      }
      if (previousTarget < 235) expect(ca - previousTarget, seed.enName).toBeGreaterThan(10)
      expect(ca, seed.enName).toBeGreaterThanOrEqual(previousTarget - 0.05)
      totalCa += ca
    }
    expect(unchangedHighCa).toBeGreaterThan(0)
    expect(totalCa / seeds.length).toBeCloseTo(250, 2)
  })

  it('adds the new players to the normal market rotation without replacing any existing allocation', () => {
    const setup = createOwnerlessWorld(37, Date.UTC(2026, 11, 6, 6))
    const ids = new Set(newSeeds().map(s => s.id))
    const newInMarket = setup.freeStars.filter(p => ids.has(p.id))
    expect(newInMarket).toHaveLength(200)
    expect(newInMarket.map(p => [p.age, setup.world.starAges[p.id]]))
      .toEqual(newInMarket.map(p => [expectedStartingAge(p.id), expectedStartingAge(p.id)]))
    expect(newInMarket.every(p => !p.releasedToMarket && (starMarketDays(p)?.length ?? 0) >= 4)).toBe(true)
    expect(setup.world.clubs.every(club => club.starPlayerIds.every(id => !ids.has(id)))).toBe(true)
    expect(setup.reserveStars.some(p => ids.has(p.id))).toBe(false)
  })

  it('offers the expansion to an old world once without replacing old listings or reissuing a reborn star', () => {
    const setup = createOwnerlessWorld(42, Date.UTC(2026, 11, 6, 6))
    const newIds = new Set(newSeeds().map(s => s.id))
    const oldMarket = setup.freeStars.filter(p => !newIds.has(p.id))
    const reserve = setup.reserveStars.slice()
    const world = setup.world
    for (const id of newIds) delete world.starAges[id]
    const reborn = createPlayerFromSeed(newSeeds()[0])
    reborn.id = `regen-${reborn.id}-2`
    reborn.generation = 1
    const input = { world, marketPool: oldMarket.slice(), reserveStars: reserve, humanRosters: [[reborn]], allowUnloadedClubStars: true }
    const before = structuredClone([oldMarket, reserve])
    const first = reconcileWorldStars(input)
    expect(first.totalSeeds).toBe(1000)
    expect(first.totalPresent).toBe(1000)
    expect(first.recoveredStars).toBe(199)
    expect(input.marketPool.slice(0, oldMarket.length)).toEqual(before[0])
    expect(reserve).toEqual(before[1])
    const recovered = input.marketPool.filter(p => p.starKey && newIds.has(p.starKey))
    expect(recovered).toHaveLength(199)
    expect(recovered.map(p => [p.age, world.starAges[p.id]]))
      .toEqual(recovered.map(p => [expectedStartingAge(p.id), expectedStartingAge(p.id)]))
    expect(input.marketPool.some(p => p.starKey === reborn.starKey)).toBe(false)
    expect(reconcileWorldStars(input).recoveredStars).toBe(0)
  })
})
