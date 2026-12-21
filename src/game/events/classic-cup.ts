import { BEIJING_OFFSET_MS, DAY_MS, HOUR_MS, beijingDayIndex, seasonEndAt } from '../calendar.ts'
import { matchConditionLoss } from '../condition.ts'
import { matchEnvironmentPhysics } from '../match/environment.ts'
import { emptyCupRow, sortCupTable, updateCupTable } from '../cup-table.ts'
import { recordMatchDiscipline } from '../discipline.ts'
import { FORMATIONS } from '../data/formations.ts'
import { emptyAutoSubs, validateAutoSubPlan } from '../match/management.ts'
import { derivedRng, splitSeed } from '../rng.ts'
import { autoFillLineup, BENCH_SIZE, validateLineup } from '../squad.ts'
import { isMatchPlanId } from '../pes/match-plan.ts'
import { isStyleId, legacyTacticsFromInstructions, tryValidateInstructions } from '../pes/tactics.ts'
import { validateBackupTactics, validateMatchPlanRules } from '../pes/tactical-plan.ts'
import type { AITeam, AutoSubPlan, CupGroupState, LegendBook, Lineup, MatchRecord, SeasonState, Suspension } from '../types.ts'
import { CLASSIC_CUP_REWARD_BOOK } from '../data/legend-cup-skill.ts'
import { isNationalTemplateId, NATIONAL_TEMPLATE_IDS, nationalTeam, type NationalTemplateId } from './national-templates.ts'
import { buildClassicCupEnvironments, leagueRoundAtTime, OFFICIAL_ENVIRONMENT_SCHEDULE_VERSION } from '../match/official-environment.ts'
import type { MatchEnvironment } from '../match/environment.ts'

export const CLASSIC_CUP_MIN_SEASON = 5
export const CLASSIC_CUP_ID = 'season-event-classic-national'
export const CLASSIC_CUP_LOCK_MS = 30 * 60_000
export const CLASSIC_ROUNDS = ['小组赛第 1 轮', '小组赛第 2 轮', '小组赛第 3 轮', '十六强', '八强', '半决赛', '决赛'] as const
const RECOVERY = [0, 60, 60, 70, 65, 65, 70]
const REST_DAYS = [0, 4, 4, 4, 3, 4, 5]
export type ClassicFinish = 'champion' | 'runner-up' | 'semi-final' | 'quarter-final' | 'round-of-16' | 'group'
export const CLASSIC_FINISH: Record<ClassicFinish, string> = { champion: '冠军', 'runner-up': '亚军', 'semi-final': '四强', 'quarter-final': '八强', 'round-of-16': '十六强', group: '小组赛完赛' }
export type ClassicReward = { money: number; shopPoints: number; book?: LegendBook }
/** 六档名次奖励：冠军发 1,200,000 金币 + 唯一彩色技能书《同袍之志》（重复夺冠折算商店积分），其余档位按名次平滑递减。 */
export const CLASSIC_FINISH_REWARDS: Record<ClassicFinish, ClassicReward> = {
  champion: { money: 1_200_000, shopPoints: 0, book: CLASSIC_CUP_REWARD_BOOK },
  'runner-up': { money: 900_000, shopPoints: 240 },
  'semi-final': { money: 650_000, shopPoints: 180 },
  'quarter-final': { money: 500_000, shopPoints: 140 },
  'round-of-16': { money: 380_000, shopPoints: 100 },
  group: { money: 280_000, shopPoints: 80 },
}
export const CLASSIC_REWARD_TIERS: readonly ClassicFinish[] = ['champion', 'runner-up', 'semi-final', 'quarter-final', 'round-of-16', 'group']
const ELIMINATED: Record<number, ClassicFinish> = { 4: 'round-of-16', 5: 'quarter-final', 6: 'semi-final', 7: 'runner-up' }

export type ClassicEntry = {
  id: string; templateId: NationalTemplateId; coachId?: string; joinedAt: number; lineage: number
  lineup?: Lineup; autoSubs?: AutoSubPlan
  condition?: Record<string, number>; injuryDays?: Record<string, number>
  suspensions?: Record<string, Suspension>; yellowCounts?: Record<string, number>
  finish?: ClassicFinish
}
export type ClassicFixture = { id: string; round: number; homeId: string; awayId: string; group?: string; score?: { home: number; away: number }; shootout?: { home: number; away: number }; winnerId?: string; matchId?: string }
export type ClassicTable = { id: string; seats: string[]; groups: string[][]; fixtures: ClassicFixture[]; round: number; championId?: string }
export type ClassicCup = {
  version: 1; seasonIndex: number; seed: number; startsAt: number; enrollmentCloses: number; kickoffs: number[]
  entries: Record<string, ClassicEntry>; tables?: ClassicTable[]; seq: number
  /**
   * S5 起第 1–7 轮的固定环境；同一轮所有分桌共用，种子不含分桌 ID。
   * 首轮环境在报名截止前即可公布；旧杯赛缺省 = 标准环境。
   */
  roundEnvironments?: import('../match/environment.ts').MatchEnvironment[]
  /** 环境排期版本；与 roundEnvironments 一起保存。 */
  environmentVersion?: number
}
export type ClassicCupProjectOptions = {
  clubNameOf?: (coachId: string) => string | undefined
}
export type ClassicCupView = {
  seasonIndex: number; startsAt: number; enrollmentCloses: number; kickoffs: number[]; canEnroll: boolean; canEdit: boolean; registered: number
  own?: { entry: Omit<ClassicEntry, 'coachId'>; team: AITeam }; opponent?: { id: string; templateId: NationalTemplateId; lineup: Lineup }
  table?: ClassicTable; teams: { id: string; templateId: NationalTemplateId; ai: boolean; clubName?: string }[]
  standings: { group: string; rows: ReturnType<typeof sortCupTable> }[]
  /** S5 起每轮固定环境，报名截止前即可公布；旧杯赛缺省。 */
  environments?: MatchEnvironment[]
}
export type ClassicCupAction =
  | { action: 'enroll'; templateId: NationalTemplateId; expected?: number }
  | { action: 'lineup'; expected: number; lineup: Lineup; autoSubs?: AutoSubPlan }

const HALF_HOUR = HOUR_MS / 2
const floorSlot = (time: number): number => Math.floor((time - HALF_HOUR) / HOUR_MS) * HOUR_MS + HALF_HOUR

/** Beijing calendar slots. Enrollment closes and lineups lock together before round one. */
export function classicCupSchedule(start: number, seasonEnd: number, shift = 0): { enrollmentCloses: number; kickoffs: number[] } {
  const startDay = beijingDayIndex(start + shift) * DAY_MS - BEIJING_OFFSET_MS
  const at = (day: number, hour: number) => startDay + (day - 1) * DAY_MS + hour * HOUR_MS + HALF_HOUR
  const first = at(3, 12)
  return {
    enrollmentCloses: first - CLASSIC_CUP_LOCK_MS - shift,
    kickoffs: [first, at(3, 20), at(4, 20), at(5, 20), at(6, 20), at(7, 12), Math.min(at(7, 18), floorSlot(seasonEnd + shift - 4 * HOUR_MS))].map(t => t - shift),
  }
}

export function createClassicCup(season: Pick<SeasonState, 'index' | 'startedAt' | 'clockShift'>, seed: number): ClassicCup {
  const startsAt = season.startedAt
  const schedule = classicCupSchedule(startsAt, seasonEndAt(startsAt, season.clockShift), season.clockShift)
  const roundEnvironments = buildClassicCupEnvironments({
    worldSeed: seed,
    seasonIndex: season.index,
    kickoffs: schedule.kickoffs,
    // 环境按原计划开球时间落在联赛的哪一段选季节；与分桌/签表无关。
    leagueRoundAt: (kickoffAt) => leagueRoundAtTime({
      index: season.index,
      startedAt: startsAt,
      ...(season.clockShift ? { clockShift: season.clockShift } : {}),
    }, kickoffAt),
  })
  return {
    version: 1,
    seasonIndex: season.index,
    seed: splitSeed(seed, `classic-cup-${season.index}`),
    startsAt,
    ...schedule,
    entries: {},
    seq: 0,
    ...(season.index >= 5 ? { roundEnvironments, environmentVersion: OFFICIAL_ENVIRONMENT_SCHEDULE_VERSION } : {}),
  }
}

/** 经典杯某一轮的环境；同一轮所有分桌共用。旧杯赛缺省 = 标准环境。 */
export function classicRoundEnvironment(cup: Pick<ClassicCup, 'roundEnvironments'>, round: number): MatchEnvironment | undefined {
  const environment = cup.roundEnvironments?.[round - 1]
  return environment ? structuredClone(environment) : undefined
}

export function classicEntryOf(cup: ClassicCup, coachId: string): ClassicEntry | undefined {
  return Object.values(cup.entries).find(entry => entry.coachId === coachId)
}

export function classicTableOf(cup: ClassicCup, id: string): ClassicTable | undefined {
  return cup.tables?.find(table => table.seats.includes(id))
}

export function classicEntryTeam(entry: ClassicEntry): AITeam {
  const team = nationalTeam(entry.templateId, entry.id)
  if (entry.lineup) {
    team.lineup = structuredClone(entry.lineup)
    team.formationId = team.lineup.formationId
    team.tactics = team.lineup.tactics
  }
  for (const p of team.players) p.condition = entry.condition?.[p.id] ?? 100
  return team
}

function canEdit(cup: ClassicCup, entry: ClassicEntry | undefined, now: number): boolean {
  if (!entry || now < cup.startsAt || entry.finish) return false
  const table = classicTableOf(cup, entry.id)
  const next = table?.fixtures.find(f => !f.score && (f.homeId === entry.id || f.awayId === entry.id))
  return now < (next ? cup.kickoffs[next.round - 1] - CLASSIC_CUP_LOCK_MS : cup.enrollmentCloses)
}

/** Client submits tactics only. Never accepts players, condition, injuries or results. */
export function applyClassicCupAction(cup: ClassicCup, coachId: string, raw: unknown, now: number): { ok: true } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error })
  if (!raw || typeof raw !== 'object' || cup.seasonIndex < CLASSIC_CUP_MIN_SEASON) return fail('经典国家队杯尚未开放')
  const action = raw as ClassicCupAction
  const own = classicEntryOf(cup, coachId)
  if (own && action.expected !== own.lineage) return fail('活动阵容已经变化，请刷新后再提交')
  if (action.action === 'enroll') {
    if (cup.tables || now < cup.startsAt || now >= cup.enrollmentCloses) return fail('报名窗口已关闭')
    if (!isNationalTemplateId(action.templateId)) return fail('国家队模板无效')
    if (own) {
      if (own.templateId !== action.templateId) {
        own.templateId = action.templateId
        own.lineage++
        delete own.lineup; delete own.autoSubs
      }
    } else {
      const id = `nc${cup.seasonIndex}-h${++cup.seq}`
      cup.entries[id] = { id, coachId, templateId: action.templateId, joinedAt: now, lineage: 1 }
    }
    return { ok: true }
  }
  if (action.action !== 'lineup' || !own || !canEdit(cup, own, now)) return fail('尚未报名或活动比赛已锁阵')
  const source = action.lineup
  if (!source || !Object.hasOwn(FORMATIONS, source.formationId) || FORMATIONS[source.formationId].legacy
    || !Array.isArray(source.starters) || source.starters.length !== 11 || source.starters.some(s => !s || typeof s !== 'object') || !Array.isArray(source.bench)) return fail('阵容无效')
  const team = nationalTeam(own.templateId, own.id)
  const { tacticalInstructions, matchPlan, backupTactics, matchPlanRules } = source
  const instructions = tryValidateInstructions(tacticalInstructions ?? team.lineup.tacticalInstructions)
  if (!instructions.ok) return fail(instructions.error)
  if (source.tacticalStyle !== undefined && !isStyleId(source.tacticalStyle)) return fail('战术风格无效')
  if (matchPlan !== undefined && !isMatchPlanId(matchPlan)) return fail('比赛计划无效')
  if (backupTactics !== undefined && validateBackupTactics(backupTactics).length) return fail('备选战术无效')
  if (matchPlanRules !== undefined && validateMatchPlanRules(matchPlanRules, backupTactics).length) return fail('自定义比赛计划无效')
  if (source.customPositions !== undefined && (!source.customPositions || typeof source.customPositions !== 'object' || Array.isArray(source.customPositions) || Object.entries(source.customPositions).some(([id, pos]) =>
    !FORMATIONS[source.formationId].slots.some(s => s.id === id) || !pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y) || pos.x < 0 || pos.x > 1 || pos.y < 0 || pos.y > 1))) return fail('自定义位置无效')
  const mapObject = (item: unknown): boolean => item === undefined || (!!item && typeof item === 'object' && !Array.isArray(item))
  if (!mapObject(source.slotPositions) || !mapObject(source.slotPreferences)) return fail('位置或行动偏好无效')
  if (source.starters.some(p => typeof p.slotId !== 'string' || typeof p.playerId !== 'string' || typeof p.role !== 'string')
    || source.bench.length > BENCH_SIZE || source.bench.some(id => typeof id !== 'string')) return fail('球员或槽位无效')
  const lineup: Lineup = {
    formationId: source.formationId, starters: source.starters.map(({ slotId, playerId, role }) => ({ slotId, playerId, role })), bench: [...source.bench],
    tactics: legacyTacticsFromInstructions(instructions.value), tacticalInstructions: instructions.value,
    tacticalStyle: source.tacticalStyle, matchPlan, backupTactics, matchPlanRules,
    customPositions: source.customPositions, slotPositions: source.slotPositions, slotPreferences: source.slotPreferences, autoShout: source.autoShout === true,
  }
  const validated = validateLineup(team.players, lineup)
  if (!validated.valid) return fail(validated.errors.join('；'))
  const plan = action.autoSubs ?? emptyAutoSubs()
  const errors = validateAutoSubPlan(team.players, lineup, plan)
  if (errors.length) return fail(errors.join('；'))
  own.lineup = structuredClone(lineup)
  own.autoSubs = structuredClone(plan)
  own.lineage++
  return { ok: true }
}

const groupName = (index: number) => String.fromCharCode(65 + index)
const groupRounds = [[[0, 1], [2, 3]], [[0, 2], [3, 1]], [[3, 0], [1, 2]]] as const

function makeFixture(table: ClassicTable, round: number, idx: number, homeId: string, awayId: string, group?: string): ClassicFixture {
  return { id: `${table.id}-${round}-${idx}`, round, homeId, awayId, ...(group ? { group } : {}) }
}

export function closeClassicCupEnrollment(cup: ClassicCup, now: number): boolean {
  if (cup.tables || now < cup.enrollmentCloses) return false
  const human = Object.values(cup.entries).filter(p => p.coachId).sort((a, b) => a.joinedAt - b.joinedAt || a.id.localeCompare(b.id))
  cup.tables = []
  for (let from = 0; from < human.length; from += 32) {
    const id = `nc${cup.seasonIndex}-t${cup.tables.length + 1}`
    const seats = human.slice(from, from + 32)
    const counts = new Map(NATIONAL_TEMPLATE_IDS.map(templateId => [templateId, seats.filter(p => p.templateId === templateId).length]))
    const rng = derivedRng(cup.seed, id, 'draw')
    const shuffled = <T,>(source: readonly T[]): T[] => {
      const list = [...source]
      for (let i = list.length - 1; i > 0; i--) {
        const j = rng.int(i + 1)
        ;[list[i], list[j]] = [list[j], list[i]]
      }
      return list
    }
    const templates = shuffled(NATIONAL_TEMPLATE_IDS)
    for (let index = seats.length; index < 32; index++) {
      const templateId = templates.reduce((best, next) => counts.get(next)! < counts.get(best)! ? next : best)
      counts.set(templateId, counts.get(templateId)! + 1)
      const ai = { id: `${id}-a${index + 1}`, templateId, joinedAt: cup.enrollmentCloses, lineage: 0 }
      seats.push(ai); cup.entries[ai.id] = ai
    }
    const groups = Array.from({ length: 8 }, () => [] as string[])
    const table: ClassicTable = { id, seats: seats.map(p => p.id), groups, round: 1, fixtures: [] }
    const ordered = shuffled(seats).sort((a, b) => counts.get(b.templateId)! - counts.get(a.templateId)!)
    for (const entry of ordered) {
      const order = shuffled(groups.map((_, i) => i)).filter(i => groups[i].length < 4)
      const clashes = (i: number) => groups[i].filter(seat => cup.entries[seat].templateId === entry.templateId).length
      order.sort((a, b) => clashes(a) - clashes(b) || groups[a].length - groups[b].length)
      groups[order[0]].push(entry.id)
    }
    for (let round = 1; round <= 3; round++) {
      groups.forEach((g, i) => groupRounds[round - 1].forEach(([a, b], pair) => table.fixtures.push(makeFixture(table, round, i * 2 + pair, g[a], g[b], groupName(i)))))
    }
    cup.tables.push(table)
  }
  return true
}

export function classicStandings(cup: ClassicCup, table: ClassicTable): ClassicCupView['standings'] {
  return table.groups.map((teams, i) => {
    const group = groupName(i)
    const fixtures = table.fixtures.filter(f => f.group === group).map(f => ({ ...f, played: !!f.score }))
    const rows = teams.map(emptyCupRow)
    for (const f of fixtures) if (f.score) updateCupTable(rows, f.homeId, f.awayId, f.score)
    return { group, rows: sortCupTable({ table: rows, fixtures, index: i, teamIds: teams } satisfies CupGroupState, cup.seed) }
  })
}

export function activeClassicFixtures(table: ClassicTable): ClassicFixture[] {
  return table.championId ? [] : table.fixtures.filter(f => f.round === table.round)
}

/** Only commit finalized worker output. The score is also the per-fixture idempotence guard. */
export function settleClassicFixture(cup: ClassicCup, table: ClassicTable, fixture: ClassicFixture, record: Pick<MatchRecord, 'id' | 'score' | 'shootout' | 'keyEvents' | 'playerStats'>, settledLoss?: Readonly<Record<string, number>>): boolean {
  if (fixture.score || fixture.round !== table.round) return false
  const knockout = fixture.round >= 4
  const score = record.score
  const decision = knockout && score.home === score.away ? record.shootout : score
  if (knockout && (!decision || decision.home === decision.away)) throw new Error('淘汰赛缺少胜负结果')
  const winner = decision && decision.home !== decision.away ? decision.home > decision.away ? fixture.homeId : fixture.awayId : undefined
  fixture.score = { ...score }
  if (knockout && record.shootout) fixture.shootout = { ...record.shootout }
  fixture.winnerId = winner
  fixture.matchId = record.id
  const scale = cup.seasonIndex >= 6 ? matchEnvironmentPhysics(classicRoundEnvironment(cup, fixture.round)).conditionLossScale : 1
  for (const id of [fixture.homeId, fixture.awayId]) {
    const entry = cup.entries[id]
    const side = id === fixture.homeId ? 'home' : 'away'
    const prefix = `${id}-p`
    const condition = (entry.condition ??= {})
    for (const player of record.playerStats) {
      if (player.side !== side) continue
      const pid = player.sourceId ?? player.playerId.split(':').at(-1)!
      if (!pid.startsWith(prefix)) continue
      const loss = cup.seasonIndex >= 6 ? settledLoss?.[pid] : undefined
      condition[pid] = Math.max(1, (condition[pid] ?? 100) - (loss ?? matchConditionLoss(player.minutes, scale)))
    }
    for (const [pid, ban] of Object.entries(entry.suspensions ?? {})) if (ban.atRound <= table.round && --ban.matches <= 0) delete entry.suspensions![pid]
    entry.suspensions ??= {}; entry.yellowCounts ??= {}
    recordMatchDiscipline({ ...entry, season: { round: table.round } }, { log: record.keyEvents.filter(event => event.team === side) })
    for (const event of record.keyEvents) {
      const injury = event.injury
      if (!injury || event.team !== side || !injury.personId?.startsWith(prefix)) continue
      const injuries = (entry.injuryDays ??= {})
      injuries[injury.personId] = Math.max(injuries[injury.personId] ?? 0, injury.recoveryDays)
    }
    if (knockout && winner !== id) entry.finish = ELIMINATED[fixture.round]
  }
  return true
}

export function advanceClassicTable(cup: ClassicCup, table: ClassicTable): boolean {
  const fixtures = activeClassicFixtures(table)
  if (!fixtures.length || fixtures.some(f => !f.score)) return false
  if (table.round === 7) {
    table.championId = fixtures[0].winnerId!
    cup.entries[table.championId].finish = 'champion'
    return true
  }
  if (table.round === 3) {
    const rows = classicStandings(cup, table).map(group => group.rows)
    const qualifiers = new Set(rows.flatMap(group => group.slice(0, 2).map(row => row.teamId)))
    for (const id of table.seats) if (!qualifiers.has(id)) cup.entries[id].finish = 'group'
    // Opposite halves for A1/A2 etc. Adjacent fixtures feed the same quarter-final.
    const order = [0, 2, 4, 6, 1, 3, 5, 7]
    order.forEach((g, i) => table.fixtures.push(makeFixture(table, 4, i, rows[g][0].teamId, rows[g ^ 1][1].teamId)))
  } else if (table.round >= 4) {
    for (let i = 0; i < fixtures.length; i += 2) table.fixtures.push(makeFixture(table, table.round + 1, i / 2, fixtures[i].winnerId!, fixtures[i + 1].winnerId!))
  }
  table.round++
  const next = activeClassicFixtures(table)
  for (const id of next.flatMap(f => [f.homeId, f.awayId])) {
    const entry = cup.entries[id]
    for (const [pid, value] of Object.entries(entry.condition ?? {})) entry.condition![pid] = Math.min(100, value + RECOVERY[table.round - 1])
    for (const [pid, days] of Object.entries(entry.injuryDays ?? {})) {
      const remaining = days - REST_DAYS[table.round - 1]
      if (remaining <= 0) delete entry.injuryDays![pid]
      else entry.injuryDays![pid] = remaining
    }
  }
  return true
}

export function projectClassicCup(
  cup: ClassicCup,
  coachId: string,
  now: number,
  options?: ClassicCupProjectOptions,
): ClassicCupView {
  const own = classicEntryOf(cup, coachId)
  const table = (own ? classicTableOf(cup, own.id) : undefined) ?? cup.tables?.[0]
  const next = own && table ? activeClassicFixtures(table).find(f => !f.score && (f.homeId === own.id || f.awayId === own.id)) : undefined
  const opponent = next ? cup.entries[next.homeId === own!.id ? next.awayId : next.homeId] : undefined
  const sanitized = own ? (({ coachId: _hidden, ...entry }) => ({ entry, team: classicEntryTeam(own) }))(own) : undefined
  const maxShownRound = table ? Math.max(table.round, 3) : 0
  return {
    seasonIndex: cup.seasonIndex, startsAt: cup.startsAt, enrollmentCloses: cup.enrollmentCloses, kickoffs: cup.kickoffs,
    registered: cup.seq, canEnroll: !cup.tables && now >= cup.startsAt && now < cup.enrollmentCloses, canEdit: canEdit(cup, own, now),
    own: sanitized, table: table && { ...table, fixtures: table.fixtures.filter(f => f.round <= maxShownRound) }, ...(opponent ? { opponent: { id: opponent.id, templateId: opponent.templateId, lineup: classicEntryTeam(opponent).lineup } } : {}),
    teams: table?.seats.map(id => {
      const entry = cup.entries[id]
      const clubName = entry.coachId ? options?.clubNameOf?.(entry.coachId) : undefined
      return { id, templateId: entry.templateId, ai: !entry.coachId, ...(clubName ? { clubName } : {}) }
    }) ?? [],
    standings: table ? classicStandings(cup, table) : [],
    ...(cup.roundEnvironments ? { environments: structuredClone(cup.roundEnvironments) } : {}),
  }
}

export function classicFormation(entry: ClassicEntry, formationId: Lineup['formationId']): Lineup {
  const team = classicEntryTeam(entry)
  return autoFillLineup(team.players, formationId, team.tactics, team.lineup)
}
