import { describe, expect, it } from 'vitest'
import { createWorldGame } from '../src/game/world.ts'
import { ensureYouth, settleYouth, shiftYouthClock, youthNextScoutAt, youthView, YOUTH_WEEK_MS } from '../src/game/youth.ts'
import { applyYouthAction } from '../src/game/youth-actions.ts'
import { youthStars } from '../src/game/youth-rating.ts'
import { HOUR_MS } from '../src/game/calendar.ts'
import {
  activeYouthScoutRegion,
  applyYouthRegionProfile,
  pickYouthIntakePositions,
  setYouthScoutRegion,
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
const INTERVAL = 23 * HOUR_MS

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
  it('starts scouting before the first league kickoff and repairs a future start on an existing save', () => {
    const game = gameFor(9614, 7)
    const youth = game.youth!
    game.season.startedAt = NOW + 2 * HOUR_MS
    settleYouth(game, NOW)
    expect(youthNextScoutAt(youth)).toBe(NOW + INTERVAL)
    youth.scoutStartedAt = game.season.startedAt
    settleYouth(game, NOW)
    expect(youthNextScoutAt(youth)).toBe(NOW + INTERVAL)
    settleYouth(game, NOW + INTERVAL)
    expect(youth.scoutReport?.period).toBe(1)
  })

  it('returns four regional prospects every 23 hours including the first report and never rerolls one', () => {
    const game = gameFor(9611, 7, 'south_america')
    const youth = game.youth!
    youth.recruitPosition = 'GK'
    const first = NOW + INTERVAL
    settleYouth(game, first - 1)
    expect(youth.scoutReport).toBeUndefined()
    expect(youthNextScoutAt(youth)).toBe(first)
    expect(settleYouth(game, first)).toBe(true)
    const report = structuredClone(youth.scoutReport!)
    expect(report.candidates).toHaveLength(4)
    expect(report.candidates[0].plan.position).toBe('GK')
    expect(YOUTH_SCOUT_REGIONS.south_america.positionPool).toContain(report.candidates[1].plan.position)
    for (const { player } of report.candidates) {
      expect(player.youthOrigin?.scoutRegion).toBe('south_america')
      expect(['巴西', '阿根廷']).toContain(player.country)
    }
    expect(youth.intake.candidates).toHaveLength(0)
    expect(setYouthScoutRegion(game, 'africa').ok).toBe(true)
    expect(applyYouthAction(game, { action: 'recruit_position', position: 'CB' }, first).ok).toBe(true)
    game.youthRefreshTickets = 1
    expect(applyYouthAction(game, { action: 'refresh_intake' }, first).ok).toBe(true)
    settleYouth(game, first + INTERVAL - 1)
    expect(youth.scoutReport).toEqual(report)
    expect(youthNextScoutAt(youth)).toBe(first + INTERVAL)
    settleYouth(game, first + INTERVAL)
    expect(youth.scoutReport?.region).toBe('africa')
    expect(youth.scoutReport?.candidates[0].plan.position).toBe('CB')
    expect(applyYouthAction(game, { action: 'sign', playerId: report.candidates[0].player.id }, first + INTERVAL).ok).toBe(false)
  })

  it('uses stable half-star estimates that cover each possible potential without exposing it', () => {
    const game = gameFor(9617, 7)
    settleYouth(game, NOW + INTERVAL)
    const target = game.youth!.scoutReport!.candidates[0]
    const estimates = new Set<string>()
    for (let ceiling = 190; ceiling <= 240; ceiling++) {
      target.ceiling = ceiling
      const brief = youthView(game)!.scouting!.report!.candidates[0]
      if (brief.detailed) throw new Error('Expected an initial report')
      expect(brief).not.toHaveProperty('potentialStars')
      const { lo, hi } = brief.potentialRange
      expect(lo).toBeGreaterThanOrEqual(brief.abilityStars)
      expect(hi).toBeLessThanOrEqual(5)
      expect(lo).toBeLessThanOrEqual(youthStars(ceiling))
      expect(hi).toBeGreaterThanOrEqual(youthStars(ceiling))
      expect(hi - lo).toBeGreaterThanOrEqual(1)
      expect(Number.isInteger(lo * 2) && Number.isInteger(hi * 2)).toBe(true)
      expect(youthView(game)!.scouting!.report!.candidates[0]).toEqual(brief)
      estimates.add(`${lo}–${hi}`)
    }
    expect([...estimates].some(s => s.includes('.5'))).toBe(true)
    expect(estimates.size).toBeGreaterThan(2)
  })

  it.each(['GK', 'LWF'] as const)('retains a %s across two reports, revealing narrower ranges only after 36 hours', position => {
    const game = gameFor(9615, 7, 'south_america')
    const youth = game.youth!
    youth.recruitPosition = position
    const start = NOW + 2 * INTERVAL - 1
    const due = start + 36 * HOUR_MS
    settleYouth(game, start)
    const [target, other] = youth.scoutReport!.candidates
    const playerId = target.player.id
    const view = () => youthView(game, start)!.scouting!
    const partial = view().report!.candidates[0]
    expect(partial.ranges).toHaveLength(3)
    expect(partial.ranges.every(r => !r.hidden && r.hi - r.lo === 200)).toBe(true)
    expect(partial).not.toHaveProperty('player')
    expect(partial).not.toHaveProperty('potentialStars')
    expect(partial).toHaveProperty('potentialRange')
    expect(applyYouthAction(game, { action: 'investigate', playerId }, start).ok).toBe(true)
    expect(applyYouthAction(game, { action: 'investigate', playerId: other.player.id }, start).ok).toBe(false)
    expect(youth.scoutInvestigation?.readyAt).toBe(due)
    settleYouth(game, start + 1)
    expect(view().investigation?.brief).toEqual(partial)
    settleYouth(game, due - 1)
    expect(view().report?.period).toBe(3)
    expect(view().investigation?.brief).toEqual(partial)
    expect(settleYouth(game, due)).toBe(true)
    const detailed = view().investigation!.brief!
    expect(detailed.id).toBe(playerId)
    expect(detailed.detailed).toBe(true)
    expect(detailed).toHaveProperty('potentialStars', youthStars(target.ceiling))
    expect(detailed).not.toHaveProperty('potentialRange')
    expect(detailed.ranges.filter(r => r.hidden).length).toBeGreaterThanOrEqual(8)
    expect(detailed.ranges.filter(r => !r.hidden)).toHaveLength(position === 'GK' ? 6 : 7)
    const hidden = personalHiddenCeilingsOf(target.player)
    for (const r of detailed.ranges) {
      const ceiling = r.hidden ? hidden[r.key]! : target.player.ceilings![r.key]
      expect(r.lo).toBeLessThanOrEqual(ceiling)
      expect(r.hi).toBeGreaterThanOrEqual(ceiling)
      expect(r.hi - r.lo).toBe(r.hidden ? 3 : 100)
    }
    expect(view().investigation).not.toHaveProperty('retained')
    expect(applyYouthAction(game, { action: 'sign', playerId }, due).ok).toBe(true)
    expect(applyYouthAction(game, { action: 'sign', playerId }, due).ok).toBe(false)
    expect(youth.scoutInvestigation).toBeUndefined()
    expect(youth.members.at(-1)?.player.id).toBe(playerId)
    expect(youth.scoutReport?.candidates).toHaveLength(4)
    expect(applyYouthAction(game, { action: 'sign', playerId: youth.scoutReport!.candidates[0].player.id }, due).ok).toBe(true)
    expect(youth.intake.signed).toHaveLength(0)
  })

  it('guards investigation slots and clears them on cancellation or signing from the same batch', () => {
    const game = gameFor(9616, 7)
    const at = NOW + INTERVAL
    settleYouth(game, at)
    const [a, b] = game.youth!.scoutReport!.candidates.map(m => m.player.id)
    const act = (action: string, playerId: string) => applyYouthAction(game, { action, playerId }, at).ok
    expect(act('investigate', 'unknown')).toBe(false)
    expect(act('investigate', a)).toBe(true)
    expect(act('end_investigation', b)).toBe(false)
    expect(act('end_investigation', a)).toBe(true)
    expect(act('investigate', b)).toBe(true)
    expect(act('sign', a)).toBe(true)
    expect(game.youth!.scoutInvestigation).toBeUndefined()
    expect(act('investigate', b)).toBe(false)
    shiftYouthClock(game, INTERVAL)
    settleYouth(game, at)
    const id = game.youth!.scoutReport!.candidates[0].player.id
    expect(act('investigate', id)).toBe(true)
    shiftYouthClock(game, 36 * HOUR_MS)
    settleYouth(game, at)
    expect(game.youth!.scoutInvestigation?.completed).toBe(true)
    expect(act('end_investigation', id)).toBe(true)
    expect(act('sign', id)).toBe(false)
  })

  it('allows one signing per report independently of weekly recruitment, respecting academy capacity', () => {
    const game = gameFor(9612, 7)
    const youth = game.youth!
    const first = NOW + INTERVAL
    settleYouth(game, first)
    const [a, b] = youth.scoutReport!.candidates
    const sign = (playerId: string, at = first) => applyYouthAction(game, { action: 'sign', playerId }, at)
    expect(sign(a.player.id).ok).toBe(true)
    expect(youth.members.at(-1)?.player.id).toBe(a.player.id)
    expect(youth.intake.signed).toEqual([])
    expect(sign(a.player.id).ok).toBe(false)
    expect(sign(b.player.id).ok).toBe(false)
    settleYouth(game, first + INTERVAL)
    expect(sign(youth.scoutReport!.candidates[0].player.id, first + INTERVAL).ok).toBe(true)
    settleYouth(game, first + INTERVAL * 2)
    expect(sign(youth.scoutReport!.candidates[0].player.id, first + INTERVAL * 2).error).toContain('已满')
    expect(youth.members).toHaveLength(8)
  })

  it('skips missed reports, follows the offline clock and stays locked before S7', () => {
    const legacy = gameFor(9613, 6)
    settleYouth(legacy, NOW + YOUTH_WEEK_MS)
    expect(legacy.youth!.scoutReport).toBeUndefined()
    const game = gameFor(9613, 7)
    const fast = structuredClone(game)
    const delta = 6 * INTERVAL
    settleYouth(game, NOW + delta)
    settleYouth(fast, NOW)
    shiftYouthClock(fast, delta)
    settleYouth(fast, NOW)
    expect(fast.youth!.scoutReport?.period).toBe(6)
    expect(fast.youth!.scoutReport?.candidates.map(m => m.player.id)).toEqual(game.youth!.scoutReport!.candidates.map(m => m.player.id))
    expect(youthNextScoutAt(fast.youth!)).toBe(NOW + INTERVAL)
  })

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
