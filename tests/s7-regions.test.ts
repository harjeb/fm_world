import { describe, expect, it } from 'vitest'
import { createWorldGame } from '../src/game/world.ts'
import { ensureYouth, settleYouth, YOUTH_WEEK_MS } from '../src/game/youth.ts'
import {
  activeYouthScoutRegion,
  applyYouthRegionProfile,
  pickYouthIntakePositions,
  YOUTH_SCOUT_REGION_ORDER,
  YOUTH_SCOUT_REGIONS,
  type YouthScoutRegionId,
} from '../src/game/youth-regions.ts'
import { personalHiddenCeilingsOf } from '../src/game/hidden-ceilings.ts'
import { caCeilingOf } from '../src/game/ca.ts'
import { attrLimit, isMainAttr } from '../src/game/scale.ts'
import { createRandomPlayer } from '../src/game/data/random-players.ts'
import { ALL_ATTRIBUTES, type AttrKey } from '../src/game/types.ts'

const NOW = Date.UTC(2027, 5, 1)

function gameFor(seed: number, season: number, region: YouthScoutRegionId = 'balanced') {
  const game = createWorldGame(seed, undefined, '区域青训测试', NOW)
  game.season.index = season
  if (game.world) game.world.seasonIndex = season
  game.season.fixtures.forEach(f => { f.played = true })
  ensureYouth(game, NOW)
  game.youth!.scoutRegion = region
  return game
}

function intakeCandidates(seed: number, season: number, region: YouthScoutRegionId, recruitPosition: 'CF' | 'GK' | 'CMF' = 'CF') {
  const game = gameFor(seed, season, region)
  game.youth!.recruitPosition = recruitPosition
  settleYouth(game, NOW + YOUTH_WEEK_MS)
  return game.youth!.intake.candidates
}

describe('S7 global youth scouting regions', () => {
  it('gates region behaviour to S7+ and keeps balanced / pre-S7 intake deterministic and unchanged', () => {
    const balancedS7 = intakeCandidates(9101, 7, 'balanced')
    const unsetS7 = (() => {
      const game = gameFor(9101, 7, 'balanced')
      delete game.youth!.scoutRegion
      game.youth!.recruitPosition = 'CF'
      settleYouth(game, NOW + YOUTH_WEEK_MS)
      return game.youth!.intake.candidates
    })()
    expect(unsetS7).toEqual(balancedS7)

    const balancedS6 = intakeCandidates(9102, 6, 'balanced')
    const gkS6 = intakeCandidates(9102, 6, 'gk_cradle')
    expect(gkS6).toEqual(balancedS6)

    const game = gameFor(9103, 6, 'gk_cradle')
    expect(activeYouthScoutRegion(game.youth, 6)).toBe('balanced')
    expect(pickYouthIntakePositions(game.youth!, 1, 5, 6)).toEqual(pickYouthIntakePositions({ ...game.youth!, scoutRegion: 'balanced' }, 1, 5, 6))

    const first = intakeCandidates(9104, 7, 'south_america')
    const second = intakeCandidates(9104, 7, 'south_america')
    expect(second).toEqual(first)
  })

  it('tilts potential attribute ceilings per region while strictly preserving PA and peak CA', () => {
    const cases: { region: YouthScoutRegionId; boosted: AttrKey; neutral: AttrKey; gk?: boolean }[] = [
      { region: 'south_america', boosted: 'dribbling', neutral: 'tackling' },
      { region: 'west_europe', boosted: 'passing', neutral: 'shooting' },
      { region: 'north_east_europe', boosted: 'strength', neutral: 'speed' },
      { region: 'africa', boosted: 'speed', neutral: 'passing' },
      { region: 'gk_cradle', boosted: 'reflexes', neutral: 'rushing', gk: true },
    ]
    const fieldPositions = ['CB', 'W', 'CM', 'ST'] as const
    for (const item of cases) {
      let ratioBefore = 0
      let ratioAfter = 0
      const samples = 16
      for (let i = 0; i < samples; i++) {
        const player = createRandomPlayer({
          seed: 20_000 + i * 37,
          position: item.gk ? 'GK' : fieldPositions[i % fieldPositions.length],
          ...(item.gk ? { detailedPosition: 'GK' as const } : {}),
          tier: 2,
          idPrefix: `region-sample-${item.region}-${i}`,
        })
        const gk = player.positions.GK > 0
        const paBefore = player.pa
        const peakBefore = caCeilingOf(player.ceilings, gk)
        const baseBefore = { ...player.baseAttrs }
        ratioBefore += player.ceilings[item.boosted] / Math.max(1, player.ceilings[item.neutral])

        applyYouthRegionProfile(player, item.region, { maxMainCeiling: 1480 })

        expect(player.pa).toBe(paBefore)
        expect(caCeilingOf(player.ceilings, gk)).toBeCloseTo(peakBefore, 6)
        expect(player.baseAttrs).toEqual(baseBefore)
        for (const key of ALL_ATTRIBUTES) {
          expect(player.ceilings[key]).toBeLessThanOrEqual(attrLimit(key, gk) + 1e-9)
          if (isMainAttr(key, gk)) {
            expect(player.ceilings[key]).toBeGreaterThanOrEqual(player.baseAttrs[key] - 1e-9)
            expect(player.ceilings[key]).toBeLessThanOrEqual(1480 + 1e-9)
          }
        }
        ratioAfter += player.ceilings[item.boosted] / Math.max(1, player.ceilings[item.neutral])
      }
      expect(ratioAfter / samples).toBeGreaterThan((ratioBefore / samples) * 1.15)
    }

    // Balanced is a strict no-op for both ceilings and traits.
    const neutral = createRandomPlayer({ seed: 77_001, position: 'CM', tier: 2 })
    const snapshot = structuredClone(neutral)
    applyYouthRegionProfile(neutral, 'balanced', { maxMainCeiling: 1480 })
    expect(neutral).toEqual(snapshot)
  })

  it('retains regional hidden attribute priorities without increasing the set of ceilings', () => {
    const player = intakeCandidates(9801, 7, 'africa')[0].player
    expect(player.youthOrigin?.scoutRegion).toBe('africa')
    const original = structuredClone(player)
    delete original.youthOrigin!.scoutRegion
    const before = personalHiddenCeilingsOf(original)
    const after = personalHiddenCeilingsOf(player)
    expect(Object.values(after).sort()).toEqual(Object.values(before).sort())
    expect(after.endurance!).toBeGreaterThanOrEqual(before.endurance!)
    expect(after.endurance!).toBeGreaterThanOrEqual(after.vision!)
  })

  it('biases youth traits toward each region pool deterministically', () => {
    const fieldPositions = ['CB', 'W', 'CM', 'ST'] as const
    for (const region of YOUTH_SCOUT_REGION_ORDER) {
      if (region === 'balanced') continue
      const meta = YOUTH_SCOUT_REGIONS[region]
      const gkModes = region === 'gk_cradle' ? [true, false] : [false]
      for (const gkMode of gkModes) {
        const pool = new Set<string>(gkMode ? (meta.gkTraits ?? []) : meta.traits)
        expect(pool.size).toBeGreaterThan(0)
        const samples = 120
        let before = 0
        let after = 0
        for (let i = 0; i < samples; i++) {
          const original = createRandomPlayer({
            seed: 30_000 + i * 13 + (gkMode ? 500 : 0),
            position: gkMode ? 'GK' : fieldPositions[i % fieldPositions.length],
            ...(gkMode ? { detailedPosition: 'GK' as const } : {}),
            tier: 2,
            idPrefix: `trait-sample-${region}-${gkMode ? 'gk' : 'field'}-${i}`,
          })
          if (pool.has(original.traitId)) before++
          const first = structuredClone(original)
          const second = structuredClone(original)
          applyYouthRegionProfile(first, region, { maxMainCeiling: 1480 })
          applyYouthRegionProfile(second, region, { maxMainCeiling: 1480 })
          expect(first.traitId).toBe(second.traitId)
          if (pool.has(first.traitId)) after++
        }
        if (before === samples) expect(after).toBe(samples)
        else expect(after).toBeGreaterThan(before + (samples - before) * 0.2)
      }
    }
  })

  it('applies regional profiles to actual S7 intake generation with identical PA / ceiling / peak CA on shared slots', () => {
    for (const [region, boosted, neutral, gk] of [
      ['south_america', 'dribbling', 'tackling', false],
      ['africa', 'speed', 'passing', false],
      ['gk_cradle', 'reflexes', 'rushing', true],
    ] as const) {
      const recruitPosition: 'CF' | 'GK' = gk ? 'GK' : 'CF'
      const balanced = intakeCandidates(9510 + (gk ? 1 : 0), 7, 'balanced', recruitPosition)[0]
      const regional = intakeCandidates(9510 + (gk ? 1 : 0), 7, region, recruitPosition)[0]
      const balancedGk = balanced.player.positions.GK > 0
      expect(regional.player.id).toBe(balanced.player.id)
      expect(regional.ceiling).toBe(balanced.ceiling)
      expect(regional.player.pa).toBe(balanced.player.pa)
      expect(caCeilingOf(regional.player.ceilings, balancedGk)).toBeCloseTo(caCeilingOf(balanced.player.ceilings, balancedGk), 6)
      expect(regional.player.baseAttrs).toEqual(balanced.player.baseAttrs)
      expect(regional.player.ceilings[boosted] / Math.max(1, regional.player.ceilings[neutral]))
        .toBeGreaterThan(balanced.player.ceilings[boosted] / Math.max(1, balanced.player.ceilings[neutral]))
    }

    // Position pool and regional selector metadata remain consistent.
    const game = gameFor(9700, 7, 'west_europe')
    game.youth!.recruitPosition = 'CMF'
    const positions = pickYouthIntakePositions(game.youth!, 0, 5, 7)
    expect(positions[0]).toBe('CMF')
    expect(positions.slice(1).every(p => YOUTH_SCOUT_REGIONS.west_europe.positionPool.includes(p))).toBe(true)
    for (const id of YOUTH_SCOUT_REGION_ORDER) {
      expect(YOUTH_SCOUT_REGIONS[id].attributeBias.length).toBeGreaterThan(0)
    }
  })
})
