import { describe, expect, it } from 'vitest'
import { DETAILED_POSITIONS } from '../src/game/detailed-positions.ts'
import { ROLES_BY_PITCH_POSITION, roleFit } from '../src/game/data/roles.ts'
import { attrStorage } from '../src/game/scale.ts'
import { FIELD_ATTRIBUTES, GK_ATTRIBUTES, type AttrKey, type DetailedPosition } from '../src/game/types.ts'
import {
  baseScoutSubject,
  leaguePositionSubjects,
  positionReferences,
  positionRelativeRating,
  preferredPositionRatings,
  preferredRatingsWithReferences,
  scoutReportRatingBasis,
  type ScoutSubject,
} from '../src/game/scout-rating.ts'
import { untrainedPlayer } from '../src/game/cards.ts'
import { createInitialGame } from '../src/game/state.ts'

function player(rating = 60, position: DetailedPosition = 'CF', gk = false): ScoutSubject {
  const attrs = Object.fromEntries([...FIELD_ATTRIBUTES, ...GK_ATTRIBUTES].map(key => [key, attrStorage(key as AttrKey, rating, gk)]))
  return { attrs, positions: { GK: gk ? 100 : 0, CB: 0, W: 0, CM: 0, ST: 0 }, detailedPositions: { [position]: 100 } }
}

describe('position-relative scout ratings', () => {
  it('ranks the full pool and keeps the top few above 3 stars even when their role scores are close', () => {
    const roster = Array.from({ length: 41 }, (_, i) => player(60 + i / 4))
    const middle = positionRelativeRating(roster[20], 'CF', roster)!
    expect(middle.reference).toBeCloseTo(65)
    expect(middle.score).toBeCloseTo(65)
    expect(middle).toMatchObject({ stars: 3, sampleSize: 41, percentile: 50 })
    expect(positionRelativeRating(roster[40], 'CF', roster)!.stars).toBe(5)
    expect(positionRelativeRating(roster[38], 'CF', roster)!.stars).toBe(5)
    expect(positionRelativeRating(roster[0], 'CF', roster)!.stars).toBe(1)
    expect(positionRelativeRating(player(150), 'CF', roster)!.stars).toBe(5)
    expect(positionRelativeRating(player(0), 'CF', roster)!.stars).toBe(0)
  })

  it('treats ties symmetrically instead of relying on roster order or assigning every tied player 5 stars', () => {
    const roster = [player(50), player(60), player(60), player(70)]
    for (const p of roster.slice(1, 3)) expect(positionRelativeRating(p, 'CF', roster)).toMatchObject({ percentile: 50, stars: 3 })
    expect(positionRelativeRating(player(60), 'CF', [player(60)])).toMatchObject({ percentile: 50, stars: 3, sampleSize: 1 })
  })

  it('does not invent a baseline, treat unplayable positions as zero stars, or count zero references', () => {
    expect(positionRelativeRating(player(), 'CF', [])).toBeNull()
    expect(positionRelativeRating(player(), 'CF', [player(0)])).toBeNull()
    const unplayable = player(); unplayable.detailedPositions!.CF = 79
    expect(positionRelativeRating(unplayable, 'CF', [player()])).toBeNull()
    expect(positionRelativeRating(player(), 'CF', [unplayable])).toBeNull()
    expect(preferredPositionRatings(unplayable, [player()])).toEqual([])
    unplayable.detailedPositions!.CF = 80
    expect(positionRelativeRating(unplayable, 'CF', [player()])!.score).toBeCloseTo(55.2)
  })

  it('uses eligible PES roles for every detailed position including SS', () => {
    for (const position of DETAILED_POSITIONS) {
      const p = player(60, position, position === 'GK')
      const result = positionRelativeRating(p, position, [p])!
      expect(result, position).not.toBeNull()
      expect(ROLES_BY_PITCH_POSITION[position]).toContain(result.role)
      expect(result.score).toBeCloseTo(roleFit(p.attrs as Record<string, number>, result.role, position === 'GK'))
    }
    const wing = player(60, 'LB')
    expect(ROLES_BY_PITCH_POSITION.LB).toContain(positionRelativeRating(wing, 'LB', [wing])!.role)
    expect(positionRelativeRating(wing, 'LWF', [wing])).toBeNull()
  })

  it('keeps goalkeeper scales and reference populations separate', () => {
    const keeper = player(60, 'GK', true)
    const field = player(60, 'CF')
    field.detailedPositions!.GK = 100
    keeper.detailedPositions!.CF = 100
    expect(positionRelativeRating(keeper, 'GK', [field])).toBeNull()
    expect(positionRelativeRating(field, 'CF', [keeper])).toBeNull()
    expect(positionRelativeRating(keeper, 'CF', [field])).toBeNull()
    expect(positionRelativeRating(field, 'GK', [keeper])).toBeNull()
    expect(positionRelativeRating(keeper, 'GK', [keeper])!.score).toBeCloseTo(60)
  })

  it('uses supplied simulated attributes, including values above 1500, and does not impute missing role inputs', () => {
    const reference = player(100)
    const simulated = player(100)
    simulated.attrs.shooting = 2000
    const result = positionRelativeRating(simulated, 'CF', [reference])!
    expect(result.score).toBeGreaterThan(100)
    expect(result.stars).toBeGreaterThan(3)
    expect(positionRelativeRating({ ...simulated, attrs: {} }, 'CF', [reference])).toBeNull()
    expect(positionRelativeRating(reference, 'CF', [{ ...simulated, attrs: {} }])).toBeNull()
  })

  it('uses exactly the supplied roster for version comparisons and handles legacy coarse positions', () => {
    const old = player(60); const next = player(72)
    expect(positionRelativeRating(old, 'CF', [old])!.stars).toBe(3)
    expect(positionRelativeRating(next, 'CF', [old])!.stars).toBe(5)
    const legacy = { ...old, detailedPositions: undefined, positions: { ...old.positions, ST: 100 } }
    expect(positionRelativeRating(legacy, 'CF', [old])!.stars).toBe(3)
  })

  it('uses all and only the current division, including the current roster, and refuses an incomplete snapshot', () => {
    const game = createInitialGame(782)
    const [included, excluded] = game.aiTeams
    game.season.clubIds = ['player', included.id]
    const pool = leaguePositionSubjects(game)
    expect(pool).toHaveLength(game.roster.length + included.players.length)
    expect(pool).toContain(game.roster[0])
    expect(pool).toContain(included.players[0])
    expect(pool).not.toContain(excluded.players[0])
    const refs = positionReferences(pool)
    for (const subject of [game.roster[0], included.players[0]]) {
      expect(preferredRatingsWithReferences(subject, refs)).toEqual(preferredPositionRatings(subject, pool))
    }
    const players = included.players
    included.players = []
    expect(leaguePositionSubjects(game)).toEqual([])
    included.players = players
    game.season.clubIds.push('missing-team')
    expect(leaguePositionSubjects(game)).toEqual([])
    expect(preferredRatingsWithReferences(game.roster[0], positionReferences(leaguePositionSubjects(game)))).toEqual([])
  })

  it('orders playable preferred positions by score rather than relative stars', () => {
    const p = player(60); p.detailedPositions!.CMF = 80
    const cmf = player(50, 'CMF')
    expect(preferredPositionRatings(p, [p, cmf]).map(x => x.position)).toEqual(['CF', 'CMF'])
  })

  it('supports comparing untrained targets against league base snapshots without mixing trained cards', () => {
    const game = createInitialGame(783)
    for (const p of [...game.roster, ...game.aiTeams.flatMap(t => t.players)]) {
      for (const k of [...FIELD_ATTRIBUTES, ...GK_ATTRIBUTES] as AttrKey[]) {
        const gk = p.positions.GK > 0
        if (!gk && GK_ATTRIBUTES.includes(k as any)) continue
        p.baseAttrs[k] = attrStorage(k, 38, gk)
        p.attrs[k] = attrStorage(k, 100, gk)
      }
      p.version = 1
    }
    const baseTarget = player(45, 'CF')
    expect(preferredRatingsWithReferences(baseTarget, positionReferences(leaguePositionSubjects(game, 'current')))[0]!.stars).toBe(1)
    expect(preferredRatingsWithReferences(baseTarget, positionReferences(leaguePositionSubjects(game, 'base')))[0]!.stars).toBe(5)
    expect(leaguePositionSubjects(game, 'base')[0]).toEqual(baseScoutSubject(untrainedPlayer(game.roster[0])))
    expect(scoutReportRatingBasis('club')).toBe('current')
    expect(scoutReportRatingBasis('market')).toBe('base')
    expect(scoutReportRatingBasis('transfer')).toBe('base')
  })
})
