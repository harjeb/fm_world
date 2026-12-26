import { describe, expect, it } from 'vitest'
import { ALL_ATTRIBUTES, GK_ATTRIBUTES } from '../src/game/types.ts'
import type { Attributes, DetailedPosition, MatchRecord, Player, PlayerMatchStats, PositionTable, StyleId } from '../src/game/types.ts'
import type { TalentReward } from '../src/game/talent-types.ts'
import { isMainAttr } from '../src/game/scale.ts'
import { PCG32 } from '../src/game/rng.ts'
import { advanceTalent, createTalentAssignment, type TalentAssignment } from '../src/game/talent-rules.ts'

const MS_PER_MINUTE = 60_000

function rng(seed: number): () => number {
  const pcg = new PCG32(seed)
  return () => pcg.float()
}

function attrsFor(gk: boolean, main: number, hidden: number): Attributes {
  const out = {} as Attributes
  for (const key of ALL_ATTRIBUTES) {
    if (!gk && (GK_ATTRIBUTES as readonly string[]).includes(key)) out[key] = 0
    else out[key] = isMainAttr(key, gk) ? main : hidden
  }
  return out
}

function defaultStyle(detailed: DetailedPosition): StyleId {
  switch (detailed) {
    case 'GK': return 'gk_wall'
    case 'CF': return 'st_finisher'
    case 'SS': return 'st_false9'
    case 'CB': return 'cb_stopper'
    case 'LB':
    case 'RB': return 'fb_attacking'
    case 'DMF': return 'cm_destroyer'
    case 'CMF': return 'cm_playmaker'
    case 'AMF': return 'cm_creator'
    default: return 'w_dribbler'
  }
}

function makePlayer(
  id: string,
  detailed: DetailedPosition,
  options: { age?: number; style?: StyleId; attrMain?: number; attrHidden?: number; ceilMain?: number; ceilHidden?: number } = {},
): Player {
  const gk = detailed === 'GK'
  const attrMain = options.attrMain ?? 100
  const attrHidden = options.attrHidden ?? 20
  const ceilMain = options.ceilMain ?? 300
  const ceilHidden = options.ceilHidden ?? 26
  const attrs = attrsFor(gk, attrMain, attrHidden)
  const ceilings = attrsFor(gk, ceilMain, ceilHidden)
  const positions: PositionTable = { GK: 0, CB: 0, W: 0, CM: 0, ST: 0 }
  if (detailed === 'GK') positions.GK = 100
  else if (detailed === 'CB') positions.CB = 100
  else if (['LB', 'RB', 'LWF', 'RWF', 'LMF', 'RMF'].includes(detailed)) positions.W = 100
  else if (['DMF', 'CMF', 'AMF'].includes(detailed)) positions.CM = 100
  else positions.ST = 100
  return {
    id,
    seedId: id,
    name: id,
    enName: id,
    country: 'T',
    era: 'random',
    number: 1,
    foot: 'R',
    height: 180,
    attrs,
    ceilings,
    pa: 500,
    positions,
    detailedPositions: { [detailed]: 100 },
    baseDetailedPositions: { [detailed]: 100 },
    positionProfile: { version: 2, primary: detailed, floors: { [detailed]: 100 } },
    personality: { professionalism: 10, ambition: 10, adaptability: 10 },
    basePersonality: { professionalism: 10, ambition: 10, adaptability: 10 },
    traitId: 'poacher',
    style: options.style ?? defaultStyle(detailed),
    skills: [],
    version: 0,
    baseAttrs: { ...attrs },
    basePositions: { ...positions },
    condition: 100,
    energy: 100,
    age: options.age ?? 17,
  } as unknown as Player
}

let matchSequence = 0

function makeStats(playerId: string, overrides: Partial<PlayerMatchStats> = {}): PlayerMatchStats {
  const side = overrides.side ?? 'home'
  return {
    playerId,
    sourceId: playerId,
    name: playerId,
    side,
    minutes: 90,
    passes: 0,
    passesCompleted: 0,
    shots: 0,
    goals: 0,
    tackles: 0,
    interceptions: 0,
    distance: 0,
    staminaLeft: 100,
    touches: 0,
    ...overrides,
  } as PlayerMatchStats
}

function makeMatch(options: {
  id?: string
  seasonIndex?: number
  createdAt?: number
  homeId?: string
  awayId?: string
  score?: { home: number; away: number }
  omitScore?: boolean
  stats?: PlayerMatchStats[]
  goalDetails?: MatchRecord['goalDetails']
} = {}): MatchRecord {
  const homeId = options.homeId ?? 'home'
  const awayId = options.awayId ?? 'away'
  return {
    id: options.id ?? `m-${++matchSequence}`,
    seed: 1,
    createdAt: options.createdAt ?? 1_000 + matchSequence,
    seasonIndex: options.seasonIndex ?? 1,
    isLeague: true,
    homeId,
    awayId,
    homeName: homeId,
    awayName: awayId,
    score: options.omitScore ? undefined : (options.score ?? { home: 1, away: 0 }),
    result: 'win',
    stats: {} as never,
    playerStats: options.stats ?? [],
    skillStats: [],
    failureStats: [],
    keyEvents: [],
    goalDetails: options.goalDetails,
    instructions: [],
    lineup: {} as never,
    opponentId: awayId,
  } as unknown as MatchRecord
}

function emptySeason(): TalentAssignment['talents'][number]['season'] {
  return { goals: 0, assists: 0, subGoals: 0, chancesCreated: 0, cleanSheets: 0, claims: 0, full90GoodRatings: 0 }
}

function manualAssignment(
  playerId: string,
  template: string,
  name: string,
  options: {
    threshold: number
    startAge?: number
    latestAge?: number
    requiredMinutes?: number
    reward?: TalentReward
  },
): TalentAssignment {
  const requiredMinutes = options.requiredMinutes ?? 0
  return {
    version: 1,
    playerId,
    ageAtAssignment: 16,
    group: 'forward',
    talents: [{
      id: `${playerId}:talent:1`,
      template,
      name,
      tier: 0,
      startAge: options.startAge ?? 17,
      latestAge: options.latestAge ?? 24,
      requiredMinutes,
      requiredMs: requiredMinutes * MS_PER_MINUTE,
      threshold: options.threshold,
      reward: options.reward ?? { main: { shooting: 100 }, hidden: { offBall: 2 } },
      status: 'pending',
      streak: 0,
      lastTeamId: null,
      seasonIndex: 0,
      season: emptySeason(),
    }],
    cumulativeMs: 0,
    seenMatchIds: [],
    grants: [],
  }
}

type TemplateCase = {
  id: string
  name: string
  threshold: number
  matches: number
  positive: (threshold: number) => Partial<PlayerMatchStats>
  negative: (threshold: number) => Partial<PlayerMatchStats>
  score?: { home: number; away: number }
  negativeScore?: { home: number; away: number }
}

const TEMPLATE_CASES: TemplateCase[] = [
  {
    id: 'natural_finisher', name: '天生射手', threshold: 2, matches: 1,
    positive: (n) => ({ goals: n }), negative: (n) => ({ goals: n - 1 }),
  },
  {
    id: 'box_hunter', name: '禁区猎手', threshold: 3, matches: 3,
    positive: () => ({ goals: 1 }), negative: () => ({ goals: 0 }),
  },
  {
    id: 'super_sub', name: '奇兵', threshold: 4, matches: 1,
    positive: (n) => ({ goals: n, onMinute: 10 }), negative: (n) => ({ goals: n - 1, onMinute: 10 }),
  },
  {
    id: 'target_forward', name: '锋线支点', threshold: 5, matches: 1,
    positive: (n) => ({ goals: n, assists: n }), negative: (n) => ({ goals: n - 1, assists: n }),
  },
  {
    id: 'pass_master', name: '传球大师', threshold: 3, matches: 3,
    positive: () => ({ minutes: 60, assists: 1 }), negative: () => ({ minutes: 60, assists: 0 }),
  },
  {
    id: 'midfield_commander', name: '中场指挥官', threshold: 2, matches: 1,
    positive: (n) => ({ assists: n }), negative: (n) => ({ assists: n - 1 }),
  },
  {
    id: 'creator', name: '创造者', threshold: 20, matches: 1,
    positive: (n) => ({ chancesCreated: n }), negative: (n) => ({ chancesCreated: n - 1 }),
  },
  {
    id: 'metronome', name: '节拍器', threshold: 3, matches: 3,
    positive: () => ({ minutes: 90, passes: 40, passesCompleted: 36 }),
    negative: () => ({ minutes: 90, passes: 40, passesCompleted: 35 }),
  },
  {
    id: 'iron_wall', name: '铜墙铁壁', threshold: 3, matches: 3,
    positive: () => ({ minutes: 60 }), negative: () => ({ minutes: 60 }),
    score: { home: 2, away: 0 }, negativeScore: { home: 2, away: 1 },
  },
  {
    id: 'interceptor', name: '拦截专家', threshold: 7, matches: 1,
    positive: (n) => ({ tackles: n - 3, interceptions: 3 }),
    negative: (n) => ({ tackles: n - 4, interceptions: 3 }),
  },
  {
    id: 'defensive_leader', name: '防线领袖', threshold: 8, matches: 8,
    positive: () => ({ minutes: 90 }), negative: () => ({ minutes: 90 }),
    score: { home: 2, away: 0 }, negativeScore: { home: 2, away: 1 },
  },
  {
    id: 'wing_engine', name: '边路引擎', threshold: 5, matches: 1,
    positive: (n) => ({ assists: n }), negative: (n) => ({ assists: n - 1 }),
  },
  {
    id: 'hand_of_god', name: '神之手', threshold: 6, matches: 1,
    positive: (n) => ({ saves: n }), negative: (n) => ({ saves: n - 1 }),
  },
  {
    id: 'wall_of_sighs', name: '叹息之墙', threshold: 3, matches: 3,
    positive: () => ({ minutes: 60 }), negative: () => ({ minutes: 60 }),
    score: { home: 1, away: 0 }, negativeScore: { home: 1, away: 1 },
  },
  {
    id: 'lone_hero', name: '孤胆英雄', threshold: 5, matches: 1,
    positive: (n) => ({ minutes: 60, saves: n, goalsConceded: 0 }),
    negative: (n) => ({ minutes: 60, saves: n - 1, goalsConceded: 0 }),
  },
  {
    id: 'aerial_ruler', name: '高空统治', threshold: 12, matches: 1,
    positive: (n) => ({ claims: n }), negative: (n) => ({ claims: n - 1 }),
  },
  {
    id: 'calm_response', name: '沉着应对', threshold: 3, matches: 3,
    positive: () => ({ minutes: 60, rating: 7.5 }), negative: () => ({ minutes: 60, rating: 7.4 }),
  },
  {
    id: 'team_pillar', name: '场上支柱', threshold: 8, matches: 8,
    positive: () => ({ minutes: 90, rating: 7.0 }), negative: () => ({ minutes: 90, rating: 6.9 }),
  },
]

describe('S7 hidden talent rules', () => {
  it('creates valid assignments with all templates, position groups, realistic ages and deterministic rng', () => {
    expect(createTalentAssignment(makePlayer('p', 'CF'), 0, rng(1))).toBeUndefined()
    expect(createTalentAssignment(makePlayer('p', 'CF'), 5, rng(1))).toBeUndefined()
    expect(createTalentAssignment(makePlayer('p', 'CF'), 1.5, rng(1))).toBeUndefined()
    expect(createTalentAssignment(makePlayer('p', 'CF', { age: 15 }), 1, rng(1))).toBeUndefined()
    expect(createTalentAssignment(makePlayer('p', 'CF', { age: 20 }), 1, rng(1))).toBeUndefined()

    const player = makePlayer('prospect', 'CF', { age: 17 })
    const a1 = createTalentAssignment(player, 4, rng(9124))
    const a2 = createTalentAssignment(player, 4, rng(9124))
    expect(a1).toBeDefined()
    expect(a2).toBeDefined()
    expect(JSON.stringify(a1)).toBe(JSON.stringify(a2))
    expect(a1!.playerId).toBe('prospect')
    expect(a1!.grants).toEqual([])
    expect(a1!.talents.length).toBeGreaterThan(0)
    expect(a1!.talents.length).toBeLessThanOrEqual(4)
    const allowedMinutes: Record<number, number[]> = { 0: [900, 1800], 1: [2700, 3600], 2: [4500, 5400] }
    for (const talent of a1!.talents) {
      expect(talent.id).toBe(`prospect:talent:${talent.template}`)
      expect(talent.status).toBe('pending')
      expect(talent.startAge).toBeGreaterThanOrEqual(17)
      expect(talent.startAge).toBeLessThanOrEqual(talent.latestAge - 2)
      expect(talent.latestAge).toBe([21, 22, 24][talent.tier])
      expect(allowedMinutes[talent.tier]).toContain(talent.requiredMinutes)
      expect(talent.requiredMs).toBe(talent.requiredMinutes * MS_PER_MINUTE)
      expect(Object.keys(talent.reward.main).length + Object.keys(talent.reward.hidden).length).toBeGreaterThan(0)
    }
    expect(new Set(a1!.talents.map((talent) => talent.template)).size).toBe(a1!.talents.length)

    const groupExpectations: Array<[DetailedPosition, StyleId | undefined, string]> = [
      ['CF', undefined, 'forward'],
      ['SS', undefined, 'forward'],
      ['LWF', undefined, 'organization'],
      ['RWF', undefined, 'organization'],
      ['AMF', undefined, 'organization'],
      ['LMF', undefined, 'organization'],
      ['RMF', undefined, 'organization'],
      ['CMF', 'cm_playmaker', 'organization'],
      ['CMF', 'cm_destroyer', 'defense'],
      ['DMF', undefined, 'defense'],
      ['CB', undefined, 'defense'],
      ['LB', undefined, 'defense'],
      ['RB', undefined, 'defense'],
      ['GK', undefined, 'keeper'],
    ]
    for (const [position, style, expected] of groupExpectations) {
      const created = createTalentAssignment(makePlayer(`g-${position}-${style ?? ''}`, position, { age: 17, style }), 1, rng(77))
      if (position === 'GK') {
        expect(created).toBeUndefined()
        continue
      }
      expect(created, `${position} ${style ?? ''}`).toBeDefined()
      expect(created!.group).toBe(expected)
    }

    for (const age of [16, 17, 18, 19]) {
      for (const position of ['CF', 'GK'] as const) {
        const created = createTalentAssignment(makePlayer(`age-${age}-${position}`, position, { age }), 4, rng(age * 31 + (position === 'GK' ? 1 : 0)))
        if (position === 'GK') {
          expect(created).toBeUndefined()
          continue
        }
        expect(created).toBeDefined()
        for (const talent of created!.talents) {
          expect(talent.startAge).toBeGreaterThanOrEqual(age)
          expect(talent.latestAge).toBe([21, 22, 24][talent.tier])
          expect(talent.startAge).toBeLessThanOrEqual(talent.latestAge - 2)
        }
      }
    }

    const full = makePlayer('full', 'CF', { age: 17 })
    for (const key of ALL_ATTRIBUTES) {
      if (!isMainAttr(key, false) && (GK_ATTRIBUTES as readonly string[]).includes(key)) continue
      if (isMainAttr(key, false)) {
        full.attrs[key] = 1500
        full.ceilings[key] = 1500
      } else {
        full.attrs[key] = 40
        full.ceilings[key] = 40
      }
    }
    expect(createTalentAssignment(full, 1, rng(5))).toBeUndefined()
  })

  it('only exposes the fullback-only template to LB/RB', () => {
    const lbNames = new Set<string>()
    const cbNames = new Set<string>()
    for (let i = 0; i < 20; i++) {
      const lb = createTalentAssignment(makePlayer('lb', 'LB', { age: 17 }), 4, rng(500 + i))
      const cb = createTalentAssignment(makePlayer('cb', 'CB', { age: 17 }), 4, rng(900 + i))
      for (const talent of lb?.talents ?? []) lbNames.add(talent.name)
      for (const talent of cb?.talents ?? []) cbNames.add(talent.name)
    }
    expect(lbNames.has('边路引擎')).toBe(true)
    expect(cbNames.has('边路引擎')).toBe(false)
  })

  it('supports all 18 templates with positive and negative thresholds', () => {
    expect(TEMPLATE_CASES).toHaveLength(18)
    for (const testCase of TEMPLATE_CASES) {
      const positive = manualAssignment('p', testCase.id, testCase.name, {
        threshold: testCase.threshold,
        startAge: 17,
        latestAge: 24,
        requiredMinutes: 0,
      })
      for (let i = 0; i < testCase.matches; i++) {
        const match = makeMatch({
          score: testCase.score ?? { home: 1, away: 0 },
          stats: [makeStats('p', { ...testCase.positive(testCase.threshold), side: 'home' })],
        })
        const grants = advanceTalent(positive, match, 'home', 18, 'p')
        if (i < testCase.matches - 1) expect(grants, `${testCase.name} early`).toEqual([])
        else expect(grants, testCase.name).toHaveLength(1)
      }
      expect(positive.grants[0]!.name).toBe(testCase.name)

      const negative = manualAssignment('p', testCase.id, testCase.name, {
        threshold: testCase.threshold,
        startAge: 17,
        latestAge: 24,
        requiredMinutes: 0,
      })
      for (let i = 0; i < testCase.matches; i++) {
        const match = makeMatch({
          score: testCase.negativeScore ?? testCase.score ?? { home: 1, away: 0 },
          stats: [makeStats('p', { ...testCase.negative(testCase.threshold), side: 'home' })],
        })
        expect(advanceTalent(negative, match, 'home', 18, 'p'), `${testCase.name} negative`).toEqual([])
      }
      expect(negative.grants).toEqual([])
    }
  })

  it('uses exact unrounded minutes and never pays a single-match feat retroactively', () => {
    const template = 'natural_finisher'
    const a = manualAssignment('p', template, '天生射手', {
      threshold: 2,
      startAge: 19,
      latestAge: 22,
      requiredMinutes: 3600,
      reward: { main: { shooting: 250 }, hidden: { offBall: 3 } },
    })
    for (let i = 0; i < 59; i++) {
      const match = makeMatch({ stats: [makeStats('p', { minutes: 60, goals: 0 })] })
      expect(advanceTalent(a, match, 'home', 20, 'p')).toEqual([])
    }
    expect(a.cumulativeMs).toBe(59 * 60 * MS_PER_MINUTE)

    const justShort = makeMatch({ stats: [makeStats('p', { minutes: 59, goals: 3 })] })
    expect(advanceTalent(a, justShort, 'home', 20, 'p')).toEqual([])
    expect(a.cumulativeMs).toBe((59 * 60 + 59) * MS_PER_MINUTE)

    // Minutes are reached here, but this match has no qualifying contribution.
    const noFeat = makeMatch({ stats: [makeStats('p', { minutes: 60, goals: 0 })] })
    expect(advanceTalent(a, noFeat, 'home', 20, 'p')).toEqual([])
    expect(a.grants).toEqual([])

    const triggerMatch = makeMatch({ createdAt: 12_345, seasonIndex: 8, stats: [makeStats('p', { minutes: 60, goals: 2 })] })
    const grants = advanceTalent(a, triggerMatch, 'home', 20, 'p')
    expect(grants).toHaveLength(1)
    expect(grants[0]).toMatchObject({
      id: 'p:talent:1',
      name: '天生射手',
      matchId: triggerMatch.id,
      seasonIndex: 8,
      at: 12_345,
      main: { shooting: 250 },
      hidden: { offBall: 3 },
    })
    expect(grants[0]!.id).not.toContain(template)
    expect(grants[0]!.id).not.toContain('天生射手')
    expect(a.grants).toHaveLength(1)
    expect(advanceTalent(a, triggerMatch, 'home', 20, 'p')).toEqual([])
    expect(a.grants).toHaveLength(1)
    // Already granted: another qualifying match still pays nothing.
    const later = makeMatch({ stats: [makeStats('p', { minutes: 60, goals: 3 })] })
    expect(advanceTalent(a, later, 'home', 20, 'p')).toEqual([])
    expect(a.grants).toHaveLength(1)

    const exact = manualAssignment('p2', template, '天生射手', {
      threshold: 2,
      startAge: 19,
      latestAge: 22,
      requiredMinutes: 3600,
    })
    for (let i = 0; i < 59; i++) {
      const match = makeMatch({ stats: [makeStats('p2', { minutes: 60, goals: 0 })] })
      expect(advanceTalent(exact, match, 'home', 20, 'p2')).toEqual([])
    }
    const exactTrigger = makeMatch({ stats: [makeStats('p2', { minutes: 60, goals: 3 })] })
    expect(advanceTalent(exact, exactTrigger, 'home', 20, 'p2')).toHaveLength(1)
  })

  it('handles absences, short minutes, team changes and season changes in streaks', () => {
    const options = { threshold: 3, startAge: 18, latestAge: 24, requiredMinutes: 0 }

    const absences = manualAssignment('p', 'pass_master', '传球大师', options)
    const feed = (a: TalentAssignment, match: MatchRecord, teamId = 'home') => advanceTalent(a, match, teamId, 19, 'p')
    expect(feed(absences, makeMatch({ stats: [makeStats('p', { minutes: 60, assists: 1 })] }))).toEqual([])
    expect(feed(absences, makeMatch({ stats: [] }))).toEqual([])
    expect(feed(absences, makeMatch({ stats: [makeStats('p', { minutes: 60, assists: 1 })] }))).toEqual([])
    expect(feed(absences, makeMatch({ stats: [makeStats('p', { minutes: 60, assists: 1 })] }))).toEqual([])
    expect(feed(absences, makeMatch({ stats: [makeStats('p', { minutes: 59, assists: 1 })] }))).toEqual([])
    expect(feed(absences, makeMatch({ stats: [makeStats('p', { minutes: 60, assists: 1 })] }))).toEqual([])
    expect(feed(absences, makeMatch({ stats: [makeStats('p', { minutes: 60, assists: 1 })] }))).toEqual([])
    expect(feed(absences, makeMatch({ stats: [makeStats('p', { minutes: 60, assists: 1 })] }))).toHaveLength(1)

    const teamSwitch = manualAssignment('p', 'pass_master', '传球大师', options)
    const clubA = () => makeMatch({
      homeId: 'clubA',
      awayId: 'clubB',
      stats: [makeStats('p', { minutes: 60, assists: 1, side: 'home' })],
    })
    const clubB = () => makeMatch({
      homeId: 'clubB',
      awayId: 'clubA',
      stats: [makeStats('p', { minutes: 60, assists: 1, side: 'home' })],
    })
    expect(advanceTalent(teamSwitch, clubA(), 'clubA', 19, 'p')).toEqual([])
    expect(advanceTalent(teamSwitch, clubA(), 'clubA', 19, 'p')).toEqual([])
    // Moving to a different club resets the streak, even in the same season.
    expect(advanceTalent(teamSwitch, clubB(), 'clubB', 19, 'p')).toEqual([])
    expect(advanceTalent(teamSwitch, clubB(), 'clubB', 19, 'p')).toEqual([])
    expect(advanceTalent(teamSwitch, clubB(), 'clubB', 19, 'p')).toHaveLength(1)

    const seasonReset = manualAssignment('p', 'pass_master', '传球大师', options)
    expect(feed(seasonReset, makeMatch({ seasonIndex: 1, stats: [makeStats('p', { minutes: 60, assists: 1 })] }))).toEqual([])
    expect(feed(seasonReset, makeMatch({ seasonIndex: 1, stats: [makeStats('p', { minutes: 60, assists: 1 })] }))).toEqual([])
    expect(feed(seasonReset, makeMatch({ seasonIndex: 2, stats: [makeStats('p', { minutes: 60, assists: 1 })] }))).toEqual([])
    expect(feed(seasonReset, makeMatch({ seasonIndex: 2, stats: [makeStats('p', { minutes: 60, assists: 1 })] }))).toEqual([])
    expect(feed(seasonReset, makeMatch({ seasonIndex: 2, stats: [makeStats('p', { minutes: 60, assists: 1 })] }))).toHaveLength(1)
  })

  it('accumulates season stats across clubs within a season, resets by season, and requires a current contribution', () => {
    const creator = manualAssignment('p', 'creator', '创造者', {
      threshold: 20,
      startAge: 17,
      latestAge: 24,
      requiredMinutes: 60,
    })
    const first = makeMatch({
      homeId: 'clubA',
      awayId: 'clubB',
      stats: [makeStats('p', { minutes: 30, chancesCreated: 20 })],
    })
    expect(advanceTalent(creator, first, 'clubA', 18, 'p')).toEqual([])
    expect(creator.talents[0]!.season.chancesCreated).toBe(20)
    const noContribution = makeMatch({
      homeId: 'clubA',
      awayId: 'clubB',
      stats: [makeStats('p', { minutes: 60, chancesCreated: 0 })],
    })
    expect(advanceTalent(creator, noContribution, 'clubA', 18, 'p')).toEqual([])
    expect(creator.grants).toEqual([])
    const awayContribution = makeMatch({
      homeId: 'clubA',
      awayId: 'clubB',
      stats: [makeStats('p', { minutes: 30, chancesCreated: 1, side: 'away' })],
    })
    expect(advanceTalent(creator, awayContribution, 'clubB', 18, 'p')).toHaveLength(1)
    expect(creator.talents[0]!.season.chancesCreated).toBe(21)

    const reset = manualAssignment('p', 'creator', '创造者', {
      threshold: 20,
      startAge: 17,
      latestAge: 24,
      requiredMinutes: 0,
    })
    expect(advanceTalent(reset, makeMatch({ seasonIndex: 1, stats: [makeStats('p', { minutes: 90, chancesCreated: 19 })] }), 'home', 18, 'p')).toEqual([])
    expect(advanceTalent(reset, makeMatch({ seasonIndex: 2, stats: [makeStats('p', { minutes: 90, chancesCreated: 1 })] }), 'home', 18, 'p')).toEqual([])
    expect(reset.grants).toEqual([])

    const forward = manualAssignment('p', 'target_forward', '锋线支点', {
      threshold: 5,
      startAge: 17,
      latestAge: 24,
      requiredMinutes: 0,
    })
    expect(advanceTalent(forward, makeMatch({ stats: [makeStats('p', { minutes: 90, goals: 5, assists: 0 })] }), 'home', 18, 'p')).toEqual([])
    expect(advanceTalent(forward, makeMatch({ stats: [makeStats('p', { minutes: 90, goals: 0, assists: 5 })] }), 'home', 18, 'p')).toHaveLength(1)
  })

  it('counts minutes below the start age, respects inclusive latest age, and expires overage talents', () => {
    const beforeStart = manualAssignment('p', 'natural_finisher', '天生射手', {
      threshold: 2,
      startAge: 18,
      latestAge: 21,
      requiredMinutes: 60,
    })
    expect(advanceTalent(beforeStart, makeMatch({ stats: [makeStats('p', { minutes: 60, goals: 3 })] }), 'home', 17, 'p')).toEqual([])
    expect(beforeStart.cumulativeMs).toBe(60 * MS_PER_MINUTE)
    expect(advanceTalent(beforeStart, makeMatch({ stats: [makeStats('p', { minutes: 60, goals: 2 })] }), 'home', 18, 'p')).toHaveLength(1)

    const lastChance = manualAssignment('p2', 'natural_finisher', '天生射手', {
      threshold: 2,
      startAge: 18,
      latestAge: 21,
      requiredMinutes: 60,
    })
    expect(advanceTalent(lastChance, makeMatch({ stats: [makeStats('p2', { minutes: 60, goals: 2 })] }), 'home', 21, 'p2')).toHaveLength(1)

    const expired = manualAssignment('p3', 'natural_finisher', '天生射手', {
      threshold: 2,
      startAge: 18,
      latestAge: 21,
      requiredMinutes: 60,
    })
    expect(advanceTalent(expired, makeMatch({ stats: [makeStats('p3', { minutes: 60, goals: 3 })] }), 'home', 22, 'p3')).toEqual([])
    expect(expired.talents[0]!.status).toBe('expired')
    expect(advanceTalent(expired, makeMatch({ stats: [makeStats('p3', { minutes: 60, goals: 3 })] }), 'home', 18, 'p3')).toEqual([])
    expect(expired.grants).toEqual([])
  })

  it('does not treat missing data as a clean sheet, 100% passing or a substitute appearance', () => {
    const noScore = manualAssignment('gk', 'wall_of_sighs', '叹息之墙', {
      threshold: 1, startAge: 17, latestAge: 24, requiredMinutes: 0,
    })
    expect(advanceTalent(noScore, makeMatch({
      omitScore: true,
      stats: [makeStats('gk', { minutes: 90 })],
    }), 'home', 18, 'gk')).toEqual([])

    const knownConceded = manualAssignment('gk2', 'wall_of_sighs', '叹息之墙', {
      threshold: 1, startAge: 17, latestAge: 24, requiredMinutes: 0,
    })
    expect(advanceTalent(knownConceded, makeMatch({
      omitScore: true,
      stats: [makeStats('gk2', { minutes: 90, goalsConceded: 0 })],
    }), 'home', 18, 'gk2')).toHaveLength(1)

    const badPassing = manualAssignment('p', 'metronome', '节拍器', {
      threshold: 1, startAge: 17, latestAge: 24, requiredMinutes: 0,
    })
    expect(advanceTalent(badPassing, makeMatch({
      stats: [makeStats('p', { minutes: 90, passes: 40, passesCompleted: undefined as unknown as number })],
    }), 'home', 18, 'p')).toEqual([])

    const missingChances = manualAssignment('p2', 'creator', '创造者', {
      threshold: 1, startAge: 17, latestAge: 24, requiredMinutes: 0,
    })
    expect(advanceTalent(missingChances, makeMatch({
      stats: [makeStats('p2', { minutes: 90, chancesCreated: undefined as unknown as number })],
    }), 'home', 18, 'p2')).toEqual([])

    const missingSub = manualAssignment('p3', 'super_sub', '奇兵', {
      threshold: 1, startAge: 17, latestAge: 24, requiredMinutes: 0,
    })
    expect(advanceTalent(missingSub, makeMatch({
      stats: [makeStats('p3', { minutes: 60, goals: 1 })],
    }), 'home', 18, 'p3')).toEqual([])
    expect(advanceTalent(missingSub, makeMatch({
      stats: [makeStats('p3', { minutes: 60, goals: 1, onMinute: 0 })],
    }), 'home', 18, 'p3')).toEqual([])
    expect(advanceTalent(missingSub, makeMatch({
      stats: [makeStats('p3', { minutes: 60, goals: 1, onMinute: 10 })],
    }), 'home', 18, 'p3')).toHaveLength(1)
  })

  it('survives JSON round trips and keeps stable grant ids independent of slot order or count', () => {
    const reward: TalentReward = { main: { shooting: 250 }, hidden: { offBall: 3 } }
    const original = manualAssignment('stable', 'natural_finisher', '天生射手', {
      threshold: 2,
      startAge: 17,
      latestAge: 24,
      requiredMinutes: 60,
      reward,
    })
    const restored = JSON.parse(JSON.stringify(original)) as TalentAssignment
    const match = makeMatch({ seasonIndex: 4, createdAt: 99_999, stats: [makeStats('stable', { minutes: 90, goals: 2 })] })
    const grants = advanceTalent(restored, match, 'home', 18, 'stable')
    expect(grants).toHaveLength(1)
    expect(grants[0]).toEqual({
      id: 'stable:talent:1',
      name: '天生射手',
      matchId: match.id,
      seasonIndex: 4,
      at: 99_999,
      main: reward.main,
      hidden: reward.hidden,
    })
    expect(restored.grants).toHaveLength(1)

    const one = createTalentAssignment(makePlayer('same', 'CF', { age: 17 }), 1, rng(11))
    const two = createTalentAssignment(makePlayer('same', 'CF', { age: 17 }), 2, rng(22))
    for (const assignment of [one, two]) {
      expect(assignment).toBeDefined()
      for (const talent of assignment!.talents) expect(talent.id).toBe('same:talent:' + talent.template)
    }
  })

  it('replays delayed cup stats without duplicating minutes or reissuing grants', () => {
    const a = manualAssignment('p', 'pass_master', '传球大师', {
      threshold: 3, startAge: 17, latestAge: 22, requiredMinutes: 180,
    })
    const match = (n: number, assists?: number) => makeMatch({
      id: 'cup-' + n, createdAt: n, stats: [makeStats('p', { minutes: 60, assists })],
    })
    for (const m of [match(1, 1), match(3, 1), match(2)]) expect(advanceTalent(a, m, 'home', 18, 'p')).toEqual([])
    const restored = JSON.parse(JSON.stringify(a)) as TalentAssignment
    expect(advanceTalent(restored, match(2, 1), 'home', 18, 'p')[0]?.matchId).toBe('cup-3')
    expect(advanceTalent(restored, match(2, 1), 'home', 18, 'p')).toEqual([])
    expect(restored.cumulativeMs).toBe(180 * MS_PER_MINUTE)
  })

  it('does not double count a repeated match id', () => {
    const a = manualAssignment('p', 'natural_finisher', '天生射手', {
      threshold: 2,
      startAge: 17,
      latestAge: 24,
      requiredMinutes: 120,
    })
    const match = makeMatch({ stats: [makeStats('p', { minutes: 100, goals: 2 })] })
    expect(advanceTalent(a, match, 'home', 18, 'p')).toEqual([])
    expect(a.cumulativeMs).toBe(100 * MS_PER_MINUTE)
    expect(advanceTalent(a, match, 'home', 18, 'p')).toEqual([])
    expect(a.cumulativeMs).toBe(100 * MS_PER_MINUTE)
    expect(a.grants).toEqual([])
    const second = makeMatch({ stats: [makeStats('p', { minutes: 20, goals: 2 })] })
    expect(advanceTalent(a, second, 'home', 18, 'p')).toHaveLength(1)
    expect(a.seenMatchIds).toHaveLength(2)
  })
})
