import type { CupTableRow, D1PromotionPlayoff, GameState, SeasonState, SeasonTableRow, TierId, TrophyRecord, WorldState } from './types.ts'
import { computeWorldTable, hasDualD1, promotionSpotCount } from './world.ts'
import { emptyCupRow, sortCupTable, updateCupTable } from './cup-table.ts'
import { derivedRng, splitSeed } from './rng.ts'
import { GAME_DAY_MS, HOUR_MS, ROUND_INTERVAL_MS, kickoffAtForRound, seasonRoundKickoff, postseasonStartAt, roundsKickedOff, seasonEndAt } from './calendar.ts'
import { LEGEND_CUP_TEAM_IDS, isLegendCupTeamId } from './data/legend-cup-teams.ts'
import { buildSeasonCupEnvironments, leagueRoundAtTime, OFFICIAL_ENVIRONMENT_MIN_SEASON, OFFICIAL_ENVIRONMENT_SCHEDULE_VERSION } from './match/official-environment.ts'

export { seasonRoundKickoff } from './calendar.ts'

export type SeasonCupId = 'community' | 'league' | 'champions' | 'cross' | 'legend' | 'promotion' | 'd1-promotion'
export type SeasonCupStage = 'group' | 'knockout'
export type SeasonCupFixture = {
  id: string
  cupId: SeasonCupId
  round: number
  /** 缺省视为淘汰赛；'group' 为小组赛（允许平局、不发放参赛金币）。 */
  stage?: SeasonCupStage
  /** 小组赛所属组号（0=A 组，依此类推）。 */
  groupIndex?: number
  /** 两回合淘汰赛回合号：1=首回合（允许平局、发本轮参赛金），2=次回合（总比分决胜，总分平则加时、必要时点球，不重复发参赛金）。单场缺省。 */
  leg?: 1 | 2
  /** 次回合携带的首回合比分（已对齐本场主客方向：home 为本场主队首回合客场进球，away 为本场客队首回合主场进球）。 */
  aggregateOffset?: { home: number; away: number }
  homeId: string
  awayId: string
  kickoffAt: number
  played: boolean
  score?: { home: number; away: number }
  shootout?: { home: number; away: number }
  winnerId?: string
  matchId?: string
  /** 只记录已公布赛事的数据；点球大战不计。 */
  scorers?: import('./types.ts').Fixture['scorers']
  assisters?: import('./types.ts').Fixture['assisters']
  playerStats?: SeasonCupPlayerStat[]
}
export type SeasonCupPlayerStat = {
  playerId: string
  teamId: string
  name: string
  minutes: number
  shots?: number
  tackles?: number
  saves?: number
}
export type SeasonCupGroup = {
  index: number
  name: string
  teamIds: string[]
  table: CupTableRow[]
}
export type SeasonCupRound = { round: number; kickoffAt: number; stage?: SeasonCupStage; leg?: 1 | 2; byes: string[]; fixtures: SeasonCupFixture[]; environment?: import('./match/environment.ts').MatchEnvironment }
export type SeasonCup = {
  id: SeasonCupId
  name: string
  entrants: string[]
  dates: number[]
  rounds: SeasonCupRound[]
  /** 新版星联杯赛制随签表冻结；缺省兼容已生成的单败星联杯。 */
  crossFormatVersion?: 1
  /**
   * S5 起按预定档位（dates 下标）保存的环境快照；同一档位所有比赛共用。
   * 签表球队尚未确定时就能生成；改期只改日期，不重抽。旧杯赛缺省 = 标准环境。
   */
  environments?: import('./match/environment.ts').MatchEnvironment[]
  /** 环境排期版本；与 environments 一起保存。 */
  environmentVersion?: number
  /** 小组赛的分组与积分榜；纯淘汰赛缺省。 */
  groups?: SeasonCupGroup[]
  /** 升级杯已确定升入精英联赛的球队；按赛区规模分为 3 席和 6 席。 */
  promotedIds?: string[]
  championId?: string
}
export type SeasonCups = {
  version: 1
  seasonIndex: number
  qualificationRound: number
  createdAt: number
  /** 公开的抽签种子，只确定签表来源，不包含比赛结果。 */
  drawSeed?: number
  /** 已检查并补齐旧版公布比赛的 AI 参赛/冠军奖励。 */
  aiRewardVersion?: 1
  /** 兼容旧版顺延轮次字段；一天 6 轮固定赛程下恒为空数组。 */
  delayedLeagueRounds: number[]
  cups: SeasonCup[]
}

type Standing = { id: string; tier: TierId; rank: number; row: SeasonTableRow; divisionId: string }
const HOUR = HOUR_MS
const CUP_OFFSET = 2 * HOUR
const MIN_CUP_LEAD = 2 * HOUR
/** 首选黄金档（北京时间 12:00、20:00 → 紧跟 10:00、18:00 联赛之后 2 小时）；不足时启用 16:00 午后档，再不足按需补 08:00 / 00:00 / 04:00。 */
const PRIMARY_LEAGUE_BJT_HOURS = new Set([10, 18])
const FALLBACK_LEAGUE_BJT_HOURS = new Set([10, 14, 18])
const EXTRA_LEAGUE_BJT_HOUR_TIERS = [new Set([6]), new Set([22]), new Set([2])] as const
export const SEASON_CUP_QUALIFICATION_ROUND = 6
/** 传奇杯资格来自上赛季冠联前 4，赛程从第 5 轮之后启动，决赛固定排在赛季结束前 4 小时（周六 18:00）压轴收官。 */
export const LEGEND_CUP_START_ROUND = 5
const LEGEND_CUP_END_BUFFER = 4 * HOUR

/** 传奇杯决赛固定开球时刻：赛季结束前 4 小时（标准周六 22:00 开季周期下即周六 18:00）。 */
export function legendCupFinalKickoffAt(seasonStartedAt: number, shift = 0): number {
  return seasonEndAt(seasonStartedAt, shift) - LEGEND_CUP_END_BUFFER
}
export const SEASON_CUP_NAMES: Record<SeasonCupId, string> = { community: '社区杯', league: '联盟杯', champions: '冠军杯', cross: '星联杯', legend: '传奇杯', promotion: '升级杯', 'd1-promotion': '精英升级附加赛' }
export function isPromotionCupId(id?: SeasonCupId): boolean {
  return id === 'promotion' || id === 'd1-promotion'
}
const CORE_SEASON_CUP_IDS: readonly SeasonCupId[] = ['community', 'league', 'champions', 'cross']
export const LEGEND_GROUP_ROUNDS = 3
/** 传奇杯：3 轮小组赛 + 8 强/半决赛双回合 + 单场决赛。 */
export const LEGEND_TOTAL_ROUNDS = 8
export const CROSS_GROUP_COUNT = 8
export const CROSS_GROUP_TEAMS = 4
/** 星联杯：3 轮小组赛 + 16 强/8 强/半决赛双回合 + 单场决赛。 */
export const CROSS_TOTAL_ROUNDS = 10
const LEGEND_GROUP_NAMES = ['A 组', 'B 组', 'C 组', 'D 组'] as const
/** 保留旧传奇杯已抽出的对阵方向。 */
const GROUP_PAIRINGS: readonly (readonly [readonly [number, number], readonly [number, number]])[] = [
  [[0, 1], [2, 3]],
  [[2, 0], [1, 3]],
  [[0, 3], [2, 1]],
]
/** 星联杯各队三轮小组赛至少各有一场主场和客场。 */
const CROSS_GROUP_PAIRINGS: typeof GROUP_PAIRINGS = [
  [[0, 1], [2, 3]],
  [[2, 0], [3, 1]],
  [[0, 3], [1, 2]],
]
/** 8 强交叉对阵（同组前二落入不同半区）：首回合小组第 2 先主场，次回合小组第 1 享主场优势。 */
export const LEGEND_QF_SLOTS: readonly (readonly [number, number, number, number])[] = [
  [0, 0, 1, 1], // A1 vs B2
  [2, 0, 3, 1], // C1 vs D2
  [1, 0, 0, 1], // B1 vs A2
  [3, 0, 2, 1], // D1 vs C2
]

/** 同组前二位于不同半区，最早只能在决赛重逢。 */
const CROSS_RO16_SLOTS: typeof LEGEND_QF_SLOTS = [
  [0, 0, 1, 1], [2, 0, 3, 1], [4, 0, 5, 1], [6, 0, 7, 1],
  [1, 0, 0, 1], [3, 0, 2, 1], [5, 0, 4, 1], [7, 0, 6, 1],
]

export function groupedCupKnockoutSlots(cup: Pick<SeasonCup, 'id' | 'crossFormatVersion'>): typeof LEGEND_QF_SLOTS {
  return cup.id === 'cross' && cup.crossFormatVersion === 1 ? CROSS_RO16_SLOTS : LEGEND_QF_SLOTS
}

/** 该场赛季杯赛是否发放本轮参赛金：升级杯/升级附加赛不发参赛金（奖励为升级资格），小组赛不发，两回合淘汰赛仅在首回合发一次，单场淘汰赛照发。 */
export function paysSeasonCupAppearanceGold(fixture: Pick<SeasonCupFixture, 'stage' | 'leg'> & { cupId?: SeasonCupId }): boolean {
  return !isPromotionCupId(fixture.cupId) && fixture.stage !== 'group' && fixture.leg !== 2
}

/** 按已公布的完整轮次重新计算，不能用某个分区尚未公布的临时榜。 */
export function completedWorldRound(world: WorldState): number {
  if (!world.divisions.length) return 0
  let complete = 0
  for (let round = 1; round <= 38; round++) {
    if (!world.divisions.every(division => {
      const fixtures = division.fixtures.filter(fixture => fixture.round === round)
      return fixtures.length > 0 && fixtures.every(fixture => fixture.played && !!fixture.score)
    })) break
    complete = round
  }
  return complete
}

function standings(world: WorldState, round: number): Standing[] {
  const names = new Map(world.clubs.map(club => [club.id, club.name]))
  return world.divisions.flatMap(division => {
    const tier = division.tier
    if (!tier || !division.divisionId || !division.clubIds) return []
    const rows = computeWorldTable(division.clubIds, division.fixtures.filter(fixture => fixture.round <= round), names)
    return rows.map((row, index) => ({ id: row.teamId, tier, rank: index + 1, row, divisionId: division.divisionId! }))
  })
}

/** 各区同名次按场均成绩排序，最后用稳定 ID 消除服务端/客户端差异。 */
function compareStanding(a: Standing, b: Standing): number {
  const tierRank: Record<TierId, number> = { champions: 0, division1: 1, division2: 2 }
  const value = (row: SeasonTableRow, read: (r: SeasonTableRow) => number) => read(row) / Math.max(1, row.played)
  return tierRank[a.tier] - tierRank[b.tier] || a.rank - b.rank
    || value(b.row, r => r.points) - value(a.row, r => r.points)
    || value(b.row, r => r.gf - r.ga) - value(a.row, r => r.gf - r.ga)
    || value(b.row, r => r.gf) - value(a.row, r => r.gf)
    || a.id.localeCompare(b.id, 'en')
}

/** 上赛季冠军联赛最终前四（用于本赛季传奇杯资格）；首赛季或缺少记录时返回空数组。 */
export function previousChampionsTop4(world: WorldState): string[] {
  if (world.seasonIndex <= 1) return []
  const prev = world.history?.find(entry => entry.seasonIndex === world.seasonIndex - 1)
  if (!prev?.championsTop4?.length) return []
  const valid = new Set<string>()
  for (const club of world.clubs) {
    valid.add(club.id)
    if (club.squadKey) valid.add(club.squadKey)
  }
  const seen = new Set<string>()
  const result: string[] = []
  for (const id of prev.championsTop4) {
    if (!valid.has(id) || seen.has(id)) continue
    seen.add(id)
    result.push(id)
    if (result.length >= 4) break
  }
  return result
}

/** 跨赛区纯按总积分榜排名（方案 C：二级超过 4 个分区时的社区杯资格排名）。 */
function compareCrossZonePoints(a: Standing, b: Standing): number {
  return b.row.points - a.row.points
    || (b.row.gf - b.row.ga) - (a.row.gf - a.row.ga)
    || b.row.gf - a.row.gf
    || a.id.localeCompare(b.id, 'en')
}

export function seasonCupEntrants(world: WorldState, round: number): Record<SeasonCupId, string[]> {
  const rows = standings(world, round)
  const d1Count = world.divisions.filter(d => d.tier === 'division1').length
  const d2Count = world.divisions.filter(d => d.tier === 'division2').length
  const champions = rows.filter(row => row.tier === 'champions').sort(compareStanding)
  // 联盟杯：单区一级全员 20 队；双区一级各区前 16 组成 32 强（固定 5 轮）。
  const league = (d1Count >= 2
    ? rows.filter(row => row.tier === 'division1' && row.rank <= 16)
    : rows.filter(row => row.tier === 'division1')
  ).sort(compareStanding)
  // 社区杯：≤4 个二级赛区各区取前 8；超过 4 个二级赛区（方案 C）全部二级球队一起按总积分排前 32 参赛。
  const community = d2Count > 4
    ? rows.filter(row => row.tier === 'division2').sort(compareCrossZonePoints).slice(0, 32)
    : rows.filter(row => row.tier === 'division2' && row.rank <= 8).sort(compareStanding)
  // 32 队固定席位：顶级全员 20 队 + 一级 8 队（单区前 8 / 双区各前 4）+ 二级前 4。
  const d1Cross = d1Count >= 2
    ? rows.filter(row => row.tier === 'division1' && row.rank <= 4).sort(compareStanding).slice(0, 8)
    : league.filter(row => row.rank <= 8)
  const lower = rows.filter(row => row.tier === 'division2').sort(compareStanding)
  const cross = [...champions, ...d1Cross, ...lower.slice(0, 4)]
  const ids = (list: Standing[]) => list.map(row => row.id)
  const prevTop4 = previousChampionsTop4(world)
  const legend = prevTop4.length === 4 ? [...prevTop4, ...LEGEND_CUP_TEAM_IDS] : []
  return { community: ids(community), league: ids(league), champions: ids(champions), cross: ids(cross), legend, promotion: [], 'd1-promotion': [] }
}

const roundCount = (teams: number): number => teams >= 2 ? Math.ceil(Math.log2(teams)) : 0
export function shuffleSeasonCupTeams<T>(input: readonly T[], seed: number, cupId: SeasonCupId, round: number): T[] {
  const result = [...input]
  const rng = derivedRng(seed, `season-cup-${cupId}-${round}`)
  for (let i = result.length - 1; i > 0; i--) {
    const j = rng.int(i + 1)
    ;[result[i], result[j]] = [result[j], result[i]]
  }
  return result
}

/** 传奇杯 4 档分池抽签：4 支冠军联赛前 4 分入 4 个小组，12 支历史豪门按 CA 强弱分 3 档均衡分配，确保每组 1 支联赛队 + 3 支不同档位历史豪门。 */
function buildLegendGroups(entrants: readonly string[], seed: number): SeasonCupGroup[] {
  const worldClubs = entrants.filter(id => !isLegendCupTeamId(id))
  const legendClubs = entrants.filter(id => isLegendCupTeamId(id))
  const pot1 = shuffleSeasonCupTeams(worldClubs, seed, 'legend', 201)
  const pot2 = shuffleSeasonCupTeams(legendClubs.slice(0, 4), seed, 'legend', 202)
  const pot3 = shuffleSeasonCupTeams(legendClubs.slice(4, 8), seed, 'legend', 203)
  const pot4 = shuffleSeasonCupTeams(legendClubs.slice(8, 12), seed, 'legend', 204)
  return LEGEND_GROUP_NAMES.map((name, index) => {
    const raw = [pot1[index], pot2[index], pot3[index], pot4[index]].filter((id): id is string => !!id)
    const teamIds = shuffleSeasonCupTeams(raw, seed, 'legend', 210 + index)
    return { index, name, teamIds, table: teamIds.map(emptyCupRow) }
  })
}

/** 32 队按联赛级别与第 6 轮排名分成四档，每组从每档各抽一队。 */
function buildCrossGroups(entrants: readonly string[], seed: number): SeasonCupGroup[] {
  const pots = Array.from({ length: CROSS_GROUP_TEAMS }, (_, i) => shuffleSeasonCupTeams(
    entrants.slice(i * CROSS_GROUP_COUNT, (i + 1) * CROSS_GROUP_COUNT), seed, 'cross', 201 + i,
  ))
  return Array.from({ length: CROSS_GROUP_COUNT }, (_, index) => {
    const teamIds = shuffleSeasonCupTeams(pots.map(pot => pot[index]), seed, 'cross', 210 + index)
    return { index, name: `${String.fromCharCode(65 + index)} 组`, teamIds, table: teamIds.map(emptyCupRow) }
  })
}

function makeFourTeamGroupRound(cup: Pick<SeasonCup, 'id' | 'dates' | 'groups' | 'environments'>, seasonIndex: number, roundNum: number): SeasonCupRound {
  const kickoffAt = cup.dates[roundNum - 1]
  const pairings = (cup.id === 'cross' ? CROSS_GROUP_PAIRINGS : GROUP_PAIRINGS)[roundNum - 1]
  const fixtures: SeasonCupFixture[] = []
  let seq = 1
  for (const group of cup.groups ?? []) {
    for (const [homeSlot, awaySlot] of pairings) {
      fixtures.push({
        id: `sc-${seasonIndex}-${cup.id}-${roundNum}-${seq++}`,
        cupId: cup.id,
        round: roundNum,
        stage: 'group',
        groupIndex: group.index,
        homeId: group.teamIds[homeSlot],
        awayId: group.teamIds[awaySlot],
        kickoffAt,
        played: false,
      })
    }
  }
  return {
    round: roundNum,
    kickoffAt,
    stage: 'group',
    byes: [],
    fixtures,
    ...(cup.environments?.[roundNum - 1] ? { environment: structuredClone(cup.environments[roundNum - 1]!) } : {}),
  }
}

/** 按全部已公布小组赛重算并排序每组积分榜（幂等）。 */
export function refreshSeasonCupGroups(cup: SeasonCup, seed: number): void {
  if (!cup.groups?.length) return
  const allGroupFixtures = cup.rounds
    .filter(round => round.stage === 'group')
    .flatMap(round => round.fixtures)
  for (const group of cup.groups) {
    const rows = group.teamIds.map(emptyCupRow)
    const groupFixtures = allGroupFixtures.filter(fixture => fixture.groupIndex === group.index)
    for (const fixture of groupFixtures) {
      if (fixture.played && fixture.score) updateCupTable(rows, fixture.homeId, fixture.awayId, fixture.score)
    }
    group.table = sortCupTable(
      { index: group.index, teamIds: group.teamIds, fixtures: groupFixtures, table: rows },
      splitSeed(seed, `season-cup-${cup.id}-group-${group.index}`),
    )
  }
}

function makeFixedKnockoutRound(
  cup: Pick<SeasonCup, 'id' | 'dates' | 'environments'>,
  seasonIndex: number,
  roundNum: number,
  entries: readonly { homeId: string; awayId: string; aggregateOffset?: { home: number; away: number } }[],
  leg?: 1 | 2,
): SeasonCupRound {
  const kickoffAt = cup.dates[roundNum - 1]
  const fixtures: SeasonCupFixture[] = entries.map((entry, index) => ({
    id: `sc-${seasonIndex}-${cup.id}-${roundNum}-${index + 1}`,
    cupId: cup.id,
    round: roundNum,
    stage: 'knockout',
    ...(leg ? { leg } : {}),
    ...(entry.aggregateOffset ? { aggregateOffset: { ...entry.aggregateOffset } } : {}),
    homeId: entry.homeId,
    awayId: entry.awayId,
    kickoffAt,
    played: false,
  }))
  return {
    round: roundNum,
    kickoffAt,
    stage: 'knockout',
    ...(leg ? { leg } : {}),
    byes: [],
    fixtures,
    ...(cup.environments?.[roundNum - 1] ? { environment: structuredClone(cup.environments[roundNum - 1]!) } : {}),
  }
}

/** 只生成当前轮；未来对阵等待前轮公布后再生成。 */
function makeRound(cup: Pick<SeasonCup, 'id' | 'dates' | 'environments'>, seasonIndex: number, number: number, players: string[], seed: number): SeasonCupRound {
  const power = 2 ** Math.floor(Math.log2(players.length))
  const byeCount = players.length === power ? 0 : 2 * power - players.length
  const byes = players.slice(0, byeCount)
  const kickoffAt = cup.dates[number - 1]
  const playing = shuffleSeasonCupTeams(players.slice(byeCount), seed, cup.id, number)
  const fixtures: SeasonCupFixture[] = []
  for (let i = 0; i < playing.length; i += 2) {
    fixtures.push({ id: `sc-${seasonIndex}-${cup.id}-${number}-${i / 2 + 1}`, cupId: cup.id, round: number, homeId: playing[i], awayId: playing[i + 1], kickoffAt, played: false })
  }
  return {
    round: number,
    kickoffAt,
    byes,
    fixtures,
    ...(cup.environments?.[number - 1] ? { environment: structuredClone(cup.environments[number - 1]!) } : {}),
  }
}

/** 按持久化的有效开球时间计算轮次；旧赛季仍走原有日历。 */
export function worldRoundsKickedOff(world: WorldState, now: number): number {
  if (!world.seasonCups || world.seasonCups.seasonIndex !== world.seasonIndex) return roundsKickedOff(world.seasonStartedAt, now, world.clockShift)
  const season = world.divisions[0]
  if (!season) return 0
  let count = 0
  for (let round = 1; round <= 38; round++) {
    if (seasonRoundKickoff(season, round) > now) break
    count = round
  }
  return count
}

/** 收集未来可用的常规杯赛中点槽位（北京时间 12:00 / 20:00 优先，不够时启用 16:00，再按需补 08:00 等），跳过已被占用的时刻。 */
function collectCupSlots(
  world: WorldState,
  fromRound: number,
  now: number,
  totalNeeded: number,
  excluded: ReadonlySet<number> = new Set(),
): number[] {
  const division = world.divisions[0]
  if (!division || totalNeeded <= 0) return []
  const end = postseasonStartAt(world.seasonStartedAt, world.clockShift)
  const pick = (allowedHours: ReadonlySet<number>): number[] => {
    const slots: number[] = []
    for (let round = fromRound; round <= 38; round++) {
      const leagueAt = seasonRoundKickoff(division, round)
      const localHour = new Date(leagueAt + 8 * HOUR).getUTCHours()
      const cupAt = leagueAt + CUP_OFFSET
      if (!allowedHours.has(localHour) || cupAt < now + MIN_CUP_LEAD || cupAt >= end || excluded.has(cupAt)) continue
      const peers = world.divisions.flatMap(item => item.fixtures.filter(fixture => fixture.round === round))
      if (!peers.length || peers.some(fixture => fixture.kickoffAt !== leagueAt)) continue
      slots.push(cupAt)
    }
    return slots
  }
  const primary = pick(PRIMARY_LEAGUE_BJT_HOURS)
  if (primary.length >= totalNeeded) return primary.slice(0, totalNeeded)
  const fallback = pick(FALLBACK_LEAGUE_BJT_HOURS)
  if (fallback.length >= totalNeeded) return fallback.slice(0, totalNeeded)
  // 优先保留全部 12:00 / 16:00 / 20:00 黄金/午后档，仅按需从 08:00 等扩展档补足缺口。
  const merged = [...fallback]
  const used = new Set(merged)
  for (const tier of EXTRA_LEAGUE_BJT_HOUR_TIERS) {
    if (merged.length >= totalNeeded) break
    for (const slot of pick(tier)) {
      if (used.has(slot)) continue
      used.add(slot)
      merged.push(slot)
      if (merged.length >= totalNeeded) break
    }
  }
  return merged.sort((a, b) => a - b)
}

/**
 * 收集传奇杯槽位：从第 5 轮之后启动，末轮决赛固定排在赛季结束前 4 小时（周六 18:00）压轴举行，
 * 其余前几轮按时间均匀拉开间隔，优先全部使用北京时间 08:00 / 16:00 / 20:00，避开星联杯专用的 12:00 / 00:00 档期。
 */
function collectLegendCupSlots(
  world: WorldState,
  now: number,
  totalNeeded: number,
  excluded: ReadonlySet<number> = new Set(),
): number[] {
  const division = world.divisions[0]
  if (!division || totalNeeded <= 0) return []
  const round5At = seasonRoundKickoff(division, LEGEND_CUP_START_ROUND)
  const minAt = Math.max(round5At + CUP_OFFSET, now + MIN_CUP_LEAD)
  const finalAt = legendCupFinalKickoffAt(world.seasonStartedAt, world.clockShift)
  if (minAt > finalAt) return []
  const reserveFinal = !excluded.has(finalAt)
  if (totalNeeded === 1) return reserveFinal ? [finalAt] : []
  const earlierNeeded = reserveFinal ? totalNeeded - 1 : totalNeeded
  const earlierMaxAt = reserveFinal ? finalAt - CUP_OFFSET : finalAt
  // 所有与联赛中点（每 4 小时一档）对齐的候选时刻，覆盖至决赛前至少 2 小时。
  const allCandidates: number[] = []
  for (let t = round5At + CUP_OFFSET; t <= earlierMaxAt; t += ROUND_INTERVAL_MS) {
    if (t >= minAt && !excluded.has(t)) allCandidates.push(t)
  }
  const byCupBjtHours = (hours: ReadonlySet<number>) =>
    allCandidates.filter(t => hours.has(new Date(t + 8 * HOUR).getUTCHours()))
  const golden = byCupBjtHours(new Set([8, 16, 20]))
  let pool = golden
  if (pool.length < earlierNeeded) {
    const merged = [...golden]
    const seen = new Set(merged)
    for (const extraHour of [12, 0, 4]) {
      if (merged.length >= earlierNeeded) break
      for (const t of byCupBjtHours(new Set([extraHour]))) {
        if (seen.has(t)) continue
        seen.add(t)
        merged.push(t)
      }
    }
    pool = merged.sort((a, b) => a - b)
  }
  if (pool.length < earlierNeeded) return []
  const picked: number[] = []
  if (earlierNeeded === 1) {
    picked.push(pool[0])
  } else {
    // 从首档（第 5 轮后）到末档按时间等距挑出 earlierNeeded 档，最大化每轮恢复间隔。
    const first = pool[0], last = pool[pool.length - 1]
    const used = new Set<number>()
    for (let i = 0; i < earlierNeeded; i++) {
      const target = first + (i * (last - first)) / (earlierNeeded - 1)
      let best = -1, bestDist = Infinity
      for (const slot of pool) {
        if (used.has(slot)) continue
        const dist = Math.abs(slot - target)
        if (dist < bestDist) { bestDist = dist; best = slot }
      }
      if (best < 0) return []
      used.add(best)
      picked.push(best)
    }
  }
  if (reserveFinal) picked.push(finalAt)
  return picked.sort((a, b) => a - b)
}

/** 将尚未开球的本赛季传奇杯决赛校准至赛季结束前 4 小时（周六 18:00），确保当前赛季即时生效。 */
export function alignLegendCupFinalSlot(world: WorldState, now: number): boolean {
  const cups = world.seasonCups?.seasonIndex === world.seasonIndex ? world.seasonCups.cups : null
  const legend = cups?.find(cup => cup.id === 'legend')
  if (!legend || legend.championId || legend.dates.length < LEGEND_TOTAL_ROUNDS) return false
  const lastIdx = legend.dates.length - 1
  const target = legendCupFinalKickoffAt(world.seasonStartedAt, world.clockShift)
  if (legend.dates[lastIdx] === target) return false
  if (now >= target - 30 * 60 * 1000) return false
  const prevSlot = lastIdx > 0 ? legend.dates[lastIdx - 1] : 0
  if (target <= prevSlot) return false
  const finalRound = legend.rounds[lastIdx]
  if (finalRound && finalRound.fixtures.some(f => f.played)) return false
  legend.dates[lastIdx] = target
  if (finalRound) {
    finalRound.kickoffAt = target
    for (const fixture of finalRound.fixtures) fixture.kickoffAt = target
  }
  return true
}

function splitCupSlots(
  slots: readonly number[],
  tierRounds: number,
  crossRounds: number,
): { tierDays: number[]; crossDays: number[] } {
  const tierDays: number[] = []
  const crossDays: number[] = []
  for (const slot of slots) {
    const tierLeft = tierRounds - tierDays.length
    const crossLeft = crossRounds - crossDays.length
    if (tierLeft > 0 && tierLeft >= crossLeft) tierDays.push(slot)
    else if (crossLeft > 0) crossDays.push(slot)
    else if (tierLeft > 0) tierDays.push(slot)
  }
  return { tierDays, crossDays }
}

/** 星联杯固定优先北京时间 12:00 与 00:00（24:00），延迟重排不足时再回退至 20:00 / 16:00 / 08:00，不使用 04:00。 */
function crossSlotCost(at: number): number {
  switch (new Date(at + 8 * HOUR).getUTCHours()) {
    case 12: case 0: return 0
    case 20: return 16
    case 16: return 32
    case 8: return 64
    default: return Infinity
  }
}

/** 级别杯（社区杯/联盟杯/冠军杯）优先 20:00 / 12:00 与 16:00，尽量避开 08:00 与午夜 00:00。 */
function tierSlotCost(at: number): number {
  switch (new Date(at + 8 * HOUR).getUTCHours()) {
    case 12: case 20: return 0
    case 16: return 1
    case 8: return 16
    case 0: return 256
    default: return Infinity
  }
}

/** 在给定间隔下，优先全部排入 12:00 / 00:00，槽位不足时再按次优顺序补齐。 */
function spacedCrossDays(slots: number[], count: number, gap: number, lastCross: number): number[] | undefined {
  const eligible = slots.filter(at => at >= lastCross + gap)
  const next = eligible.map((at, index) => {
    const i = eligible.findIndex((later, j) => j > index && later >= at + gap)
    return i < 0 ? eligible.length : i
  })
  const cost = Array.from({ length: eligible.length + 1 }, () => [0, ...Array<number>(count).fill(Infinity)])
  for (let i = eligible.length - 1; i >= 0; i--) {
    for (let n = 1; n <= count; n++) {
      cost[i][n] = Math.min(cost[i + 1][n], crossSlotCost(eligible[i]) + cost[next[i]][n - 1])
    }
  }
  if (!Number.isFinite(cost[0][count])) return undefined
  const dates: number[] = []
  for (let i = 0, n = count; n > 0;) {
    if (cost[i][n] === crossSlotCost(eligible[i]) + cost[next[i]][n - 1]) {
      dates.push(eligible[i]); i = next[i]; n--
    } else i++
  }
  return dates
}

function allocateCoreCupSlots(
  world: WorldState, fromRound: number, now: number, tierRounds: number, crossRounds: number,
  reserved: ReadonlySet<number>, groupedCross: boolean, lastCross = -Infinity,
): { tierDays: number[]; crossDays: number[] } | undefined {
  const needed = tierRounds + crossRounds
  if (!groupedCross) {
    const slots = collectCupSlots(world, fromRound, now, needed, reserved)
    return slots.length >= needed ? splitCupSlots(slots, tierRounds, crossRounds) : undefined
  }
  // 扫描全部联赛中点，星联杯优先 12:00 / 00:00（不使用 04:00），其余级别杯从剩余槽位优先取 20:00 / 16:00。
  const slots = collectCupSlots(world, fromRound, now, Infinity, reserved).filter(at => Number.isFinite(crossSlotCost(at)))
  if (slots.length < needed) return undefined
  for (const hours of [12, 8, 4]) {
    const crossDays = spacedCrossDays(slots, crossRounds, hours * HOUR, lastCross)
    if (!crossDays) continue
    const used = new Set(crossDays)
    const tierDays = slots.filter(at => !used.has(at)).sort((a, b) => tierSlotCost(a) - tierSlotCost(b) || a - b)
      .slice(0, tierRounds).sort((a, b) => a - b)
    return { tierDays, crossDays }
  }
  return undefined
}

/** 杯赛某一档位的环境；同一档位所有比赛共用。旧杯赛缺省 = 标准环境。 */
export function seasonCupRoundEnvironment(cup: Pick<SeasonCup, 'rounds' | 'environments'>, round: number): import('./match/environment.ts').MatchEnvironment | undefined {
  const environment = cup.rounds.find(item => item.round === round)?.environment ?? cup.environments?.[round - 1]
  return environment ? structuredClone(environment) : undefined
}

/** 双回合淘汰赛的档位：首版两个回合都保持标准；决赛单场不标 leg。 */
function cupSlotLeg(cup: Pick<SeasonCup, 'id' | 'dates' | 'groups'>, index: number): 1 | 2 | undefined {
  if (!cup.groups?.length || isPromotionCupId(cup.id)) return undefined
  // 传奇杯/星联杯固定 3 轮小组赛，之后是 8 强、半决赛的两回合，最后单场决赛。
  const groupRounds = 3
  if (index < groupRounds || index >= cup.dates.length - 1) return undefined
  return (index - groupRounds) % 2 === 0 ? 1 : 2
}

/**
 * 为杯赛的预定档位生成 S5 环境快照。签表球队还没确定也能算；已有快照（改期/重启/旧杯赛）
 * 一律沿用，不重抽、不回溯。档位按原计划开球时间落到联赛的哪个季节来选环境。
 */
function ensureCupEnvironments(cup: SeasonCup, world: WorldState, seed: number): void {
  if (world.seasonIndex < OFFICIAL_ENVIRONMENT_MIN_SEASON) return
  if (!cup.environments?.length) {
    cup.environmentVersion = OFFICIAL_ENVIRONMENT_SCHEDULE_VERSION
    cup.environments = buildSeasonCupEnvironments({
      worldSeed: seed,
      seasonIndex: world.seasonIndex,
      cupId: cup.id,
      slots: cup.dates.map((kickoffAt, index) => {
        const leg = cupSlotLeg(cup, index)
        return { index, kickoffAt, ...(leg ? { leg } : {}), final: index === cup.dates.length - 1 }
      }),
      leagueRoundAt: (kickoffAt) => leagueRoundAtTime({
        index: world.seasonIndex,
        startedAt: world.seasonStartedAt,
        ...(world.clockShift ? { clockShift: world.clockShift } : {}),
      }, kickoffAt),
    })
  }
  for (const [index, round] of cup.rounds.entries()) {
    const environment = cup.environments[index]
    if (environment && !round.environment) round.environment = structuredClone(environment)
  }
}

/**
 * 生成完整方案但不修改世界；支持两阶段规划：
 * 1) 第 2 赛季起（存在上赛季冠联前 4）：开季即可提前规划传奇杯，从第 5 轮后开赛并延续至赛季末；
 * 2) 第 6 轮全部公布后：补齐社区杯、联盟杯、冠军杯、星联杯 4 项杯赛，严格避开传奇杯已占档期。
 */
export function planSeasonCups(world: WorldState, seed: number, now: number): SeasonCups | undefined {
  if (!Number.isFinite(now)) return undefined
  const existing = world.seasonCups?.seasonIndex === world.seasonIndex ? world.seasonCups : undefined
  const hasCore = !!existing && CORE_SEASON_CUP_IDS.every(id => existing.cups.some(cup => cup.id === id))
  const existingLegend = existing?.cups.find(cup => cup.id === 'legend')
  if (hasCore) return undefined

  const prevTop4 = previousChampionsTop4(world)
  const canHaveLegend = prevTop4.length === 4
  const readyForCore = completedWorldRound(world) >= SEASON_CUP_QUALIFICATION_ROUND

  // 第 6 轮前：仅当本季具备传奇杯资格且尚未生成传奇杯时，先单独规划传奇杯（第 5 轮起至赛季末）。
  if (!readyForCore) {
    if (!canHaveLegend || existingLegend) return undefined
    const legendEntrants = [...prevTop4, ...LEGEND_CUP_TEAM_IDS]
    if (legendEntrants.length !== 16 || new Set(legendEntrants).size !== 16) return undefined
    const legendDates = collectLegendCupSlots(world, now, LEGEND_TOTAL_ROUNDS)
    if (legendDates.length < LEGEND_TOTAL_ROUNDS) return undefined
    const groups = buildLegendGroups(legendEntrants, seed)
    const legendCup: SeasonCup = { id: 'legend', name: SEASON_CUP_NAMES.legend, entrants: legendEntrants, dates: legendDates, rounds: [], groups }
    legendCup.rounds.push(makeFourTeamGroupRound(legendCup, world.seasonIndex, 1))
    ensureCupEnvironments(legendCup, world, seed)
    return { version: 1, seasonIndex: world.seasonIndex, qualificationRound: 0, createdAt: now, drawSeed: seed, delayedLeagueRounds: [], cups: [legendCup] }
  }

  // 第 6 轮后：规划 4 项常规杯赛；若本季应有传奇杯且尚未提前规划，则一并规划（同样延展至赛季末）。
  const qualificationRound = SEASON_CUP_QUALIFICATION_ROUND
  const entrants = seasonCupEntrants(world, qualificationRound)
  if (CORE_SEASON_CUP_IDS.some(id => entrants[id].length < 2 || new Set(entrants[id]).size !== entrants[id].length)) return undefined

  let legendCup = existingLegend ? structuredClone(existingLegend) : undefined
  if (!legendCup && canHaveLegend && entrants.legend.length === 16 && new Set(entrants.legend).size === 16) {
    const legendDates = collectLegendCupSlots(world, now, LEGEND_TOTAL_ROUNDS)
    if (legendDates.length < LEGEND_TOTAL_ROUNDS) return undefined
    const groups = buildLegendGroups(entrants.legend, existing?.drawSeed ?? seed)
    legendCup = { id: 'legend', name: SEASON_CUP_NAMES.legend, entrants: entrants.legend, dates: legendDates, rounds: [], groups }
    legendCup.rounds.push(makeFourTeamGroupRound(legendCup, world.seasonIndex, 1))
  }

  const tierRounds = Math.max(roundCount(entrants.community.length), roundCount(entrants.league.length), roundCount(entrants.champions.length))
  const newCross = entrants.cross.length === CROSS_GROUP_COUNT * CROSS_GROUP_TEAMS
  const crossRounds = newCross ? CROSS_TOTAL_ROUNDS : roundCount(entrants.cross.length)
  const reservedByLegend = new Set(legendCup?.dates ?? [])
  const slots = allocateCoreCupSlots(world, qualificationRound + 1, now, tierRounds, crossRounds, reservedByLegend, newCross)
  if (!slots) return undefined
  const drawSeed = existing?.drawSeed ?? seed
  const coreCups = CORE_SEASON_CUP_IDS.map(id => {
    if (id === 'cross' && newCross) {
      const cup: SeasonCup = { id, name: SEASON_CUP_NAMES[id], entrants: entrants[id], dates: slots.crossDays, rounds: [], crossFormatVersion: 1, groups: buildCrossGroups(entrants[id], drawSeed) }
      cup.rounds.push(makeFourTeamGroupRound(cup, world.seasonIndex, 1))
      return cup
    }
    const pool = id === 'cross' ? slots.crossDays : slots.tierDays
    const dates = pool.slice(0, roundCount(entrants[id].length))
    const cup: SeasonCup = { id, name: SEASON_CUP_NAMES[id], entrants: entrants[id], dates, rounds: [] }
    cup.rounds.push(makeRound(cup, world.seasonIndex, 1, cup.entrants, drawSeed))
    return cup
  })
  const cups = legendCup ? [...coreCups, legendCup] : coreCups
  for (const cup of cups) ensureCupEnvironments(cup, world, seed)
  return { version: 1, seasonIndex: world.seasonIndex, qualificationRound, createdAt: existing?.createdAt ?? now, drawSeed, ...(existing?.aiRewardVersion ? { aiRewardVersion: existing.aiRewardVersion } : {}), delayedLeagueRounds: [], cups }
}

/** 为升级杯收集赛后 16 小时休整期内的开球时刻；优先固定整点档（10/12/14/16/18 点），若恢复较晚则顺延至剩余窗口内均分。 */
export function collectPromotionCupSlots(world: WorldState, now: number, totalRounds: number): number[] {
  if (totalRounds <= 0) return []
  const postStart = postseasonStartAt(world.seasonStartedAt, world.clockShift)
  const endAt = seasonEndAt(world.seasonStartedAt, world.clockShift)
  const idealOffsetsHours = totalRounds === 5
    ? [4, 6, 8, 10, 12]
    : totalRounds === 3
      ? [4, 8, 12]
      : Array.from({ length: totalRounds }, (_, i) => 4 + (totalRounds === 1 ? 4 : (8 * i) / (totalRounds - 1)))
  const ideal = idealOffsetsHours.map(h => postStart + Math.round(h * HOUR))
  const minLead = 40 * 60_000
  if (now + minLead <= ideal[0] && ideal[ideal.length - 1] <= endAt - HOUR) return ideal
  const grid = 30 * 60_000
  const first = Math.ceil((now + 45 * 60_000) / grid) * grid
  const last = endAt - HOUR
  if (first > last) return []
  if (totalRounds === 1) return [first]
  if (last - first < (totalRounds - 1) * HOUR) return []
  const slots: number[] = []
  for (let i = 0; i < totalRounds; i++) {
    const raw = first + ((last - first) * i) / (totalRounds - 1)
    let snapped = Math.round(raw / grid) * grid
    if (i > 0 && snapped <= slots[i - 1]) snapped = slots[i - 1] + grid
    if (snapped > last) return []
    slots.push(snapped)
  }
  return slots
}

function promotionCupRoundCount(championCount: number, qualifierCount: number): number {
  const qualifiedCount = championCount + qualifierCount
  const groupSize = qualifiedCount === 12 ? 4 : Math.ceil(qualifiedCount / 2)
  const groupRounds = groupSize <= 2 ? 1 : 3
  return (qualifierCount > 0 ? 1 : 0) + groupRounds + 1
}

/** 预览或读取升级杯 / 精英升级附加赛在赛后 16 小时休整期内的计划开球时间戳（未排期前按标准档期推算）。 */
export function scheduledPostseasonCupDates(world: WorldState, cupId: 'promotion' | 'd1-promotion'): number[] {
  const existing = world.seasonCups?.seasonIndex === world.seasonIndex
    ? world.seasonCups.cups.find(cup => cup.id === cupId)
    : undefined
  if (existing?.dates.length) return existing.dates
  if (!Number.isFinite(world.seasonStartedAt)) return []
  if (cupId === 'd1-promotion') {
    return hasDualD1(world) ? collectPromotionCupSlots(world, world.seasonStartedAt, 2) : []
  }
  const { champions, qualifierPairs, entrants } = promotionCupQualifiers(world)
  if (entrants.length < 4) return []
  return collectPromotionCupSlots(world, world.seasonStartedAt, promotionCupRoundCount(champions.length, qualifierPairs.length))
}

/**
 * 根据二级各赛区最终积分榜提取升级杯参赛队伍：
 * - 3 席模式（≤3 个二级区且一级单区）：每区第 1 轮空，第 2/3 名踢资格赛 → 2 组循环 + 亚军附加赛决出 3 席；
 * - 6 席模式（≥4 个二级区或一级双区）：凑齐精确 12 支小组赛球队 → A/B/C 3 组 × 4 队完整单循环 + 3 场跨组附加赛决出 6 席。
 */
export function promotionCupQualifiers(world: WorldState, throughRound?: number): {
  champions: string[]
  qualifierPairs: { homeId: string; awayId: string }[]
  entrants: string[]
  spots: number
} {
  const names = new Map(world.clubs.map(club => [club.id, club.name]))
  const d2Zones = world.divisions
    .filter(division => division.tier === 'division2')
    .sort((a, b) => (a.divisionId ?? '').localeCompare(b.divisionId ?? ''))
  const spots = promotionSpotCount(world)
  const champions: string[] = []
  const qualifierPairs: { homeId: string; awayId: string }[] = []
  const entrants: string[] = []
  const tables = d2Zones.map(division => (
    division.clubIds?.length
      ? computeWorldTable(division.clubIds, throughRound === undefined ? division.fixtures : division.fixtures.filter(fixture => fixture.round <= throughRound), names)
      : division.table
  ))

  if (spots === 6 && d2Zones.length >= 4) {
    const compareRow = (a: SeasonTableRow, b: SeasonTableRow) =>
      b.points - a.points || (b.gf - b.ga) - (a.gf - a.ga) || b.gf - a.gf || a.teamId.localeCompare(b.teamId, 'en')
    const zCount = d2Zones.length
    if (zCount === 4) {
      // 4 区：每区前 2 直通（8 队），第 3/4 名踢资格赛（4 场）→ 12 队进 3 组
      for (const table of tables) {
        if (table[0]) champions.push(table[0].teamId)
        if (table[1]) champions.push(table[1].teamId)
        if (table[2] && table[3]) qualifierPairs.push({ homeId: table[2].teamId, awayId: table[3].teamId })
      }
    } else if (zCount === 5) {
      // 5 区：每区前 2 直通（10 队），5 个第 3 名取成绩最好 4 队踢 2 场资格赛 → 12 队
      const thirds: SeasonTableRow[] = []
      for (const table of tables) {
        if (table[0]) champions.push(table[0].teamId)
        if (table[1]) champions.push(table[1].teamId)
        if (table[2]) thirds.push(table[2])
      }
      thirds.sort(compareRow)
      if (thirds.length >= 4) {
        qualifierPairs.push(
          { homeId: thirds[0].teamId, awayId: thirds[3].teamId },
          { homeId: thirds[1].teamId, awayId: thirds[2].teamId },
        )
      }
    } else if (zCount === 6) {
      // 6 区：每区第 1 直通（6 队），第 2/3 名踢资格赛（6 场）→ 12 队
      for (const table of tables) {
        if (table[0]) champions.push(table[0].teamId)
        if (table[1] && table[2]) qualifierPairs.push({ homeId: table[1].teamId, awayId: table[2].teamId })
      }
    } else if (zCount < 12) {
      // 7–11 区：各区第 1 直通，剩余 (12 - N) 席由各区成绩最好第 2 名踢单场资格赛产生 → 12 队
      const seconds: SeasonTableRow[] = []
      for (const table of tables) {
        if (table[0]) champions.push(table[0].teamId)
        if (table[1]) seconds.push(table[1])
      }
      seconds.sort(compareRow)
      const needPairs = Math.max(0, 12 - champions.length)
      const pool = seconds.slice(0, needPairs * 2)
      for (let i = 0; i < needPairs && i * 2 + 1 < pool.length; i++) {
        qualifierPairs.push({ homeId: pool[i].teamId, awayId: pool[pool.length - 1 - i].teamId })
      }
    } else {
      // 12+ 区：成绩最好的区冠军轮空，其余区冠军踢资格赛凑精确 12 队
      const firsts = tables.map(t => t[0]).filter((row): row is SeasonTableRow => !!row).sort(compareRow)
      const byeCount = Math.max(0, 24 - firsts.length)
      champions.push(...firsts.slice(0, byeCount).map(r => r.teamId))
      const needPairs = 12 - byeCount
      const pool = firsts.slice(byeCount, byeCount + needPairs * 2)
      for (let i = 0; i < needPairs && i * 2 + 1 < pool.length; i++) {
        qualifierPairs.push({ homeId: pool[i].teamId, awayId: pool[pool.length - 1 - i].teamId })
      }
    }
    entrants.push(...champions, ...qualifierPairs.flatMap(p => [p.homeId, p.awayId]))
    return { champions, qualifierPairs, entrants, spots }
  }

  for (const table of tables) {
    const top3 = table.slice(0, 3).map(row => row.teamId)
    if (top3[0]) {
      champions.push(top3[0])
      entrants.push(top3[0])
    }
    if (top3[1] && top3[2]) {
      qualifierPairs.push({ homeId: top3[1], awayId: top3[2] })
      entrants.push(top3[1], top3[2])
    } else if (top3[1]) {
      champions.push(top3[1])
      entrants.push(top3[1])
    }
  }
  return { champions, qualifierPairs, entrants, spots }
}

function buildPromotionGroups(qualified: readonly string[], seed: number): SeasonCupGroup[] {
  const shuffled = shuffleSeasonCupTeams(qualified, seed, 'promotion', 201)
  // 12 队（6 升级名额模式）：严格拆成 A / B / C 三个 4 队小组，3 轮打满完整单循环！
  if (shuffled.length === 12) {
    const names = ['A 组', 'B 组', 'C 组'] as const
    return [0, 1, 2].map((index) => {
      const teamIds = shuffled.slice(index * 4, index * 4 + 4)
      return { index, name: names[index], teamIds, table: teamIds.map(emptyCupRow) }
    })
  }
  const half = Math.ceil(shuffled.length / 2)
  const lists = [shuffled.slice(0, half), shuffled.slice(half)].filter(list => list.length > 0)
  return lists.map((teamIds, index) => ({
    index,
    name: index === 0 ? 'A 组' : 'B 组',
    teamIds,
    table: teamIds.map(emptyCupRow),
  }))
}

/** 升级杯小组赛轮次配对（支持 2 / 3 / 4 / 5+ 队每组，确保每队每轮最多 1 场且 3 队组各 1 主 1 客 1 轮空）。 */
function makePromotionGroupRound(
  cup: Pick<SeasonCup, 'id' | 'dates' | 'groups' | 'environments'>,
  seasonIndex: number,
  roundNum: number,
  groupRoundIndex: number,
): SeasonCupRound {
  const kickoffAt = cup.dates[roundNum - 1]
  const fixtures: SeasonCupFixture[] = []
  const byes: string[] = []
  let seq = 1
  for (const group of cup.groups ?? []) {
    const teams = group.teamIds
    if (teams.length === 2) {
      if (groupRoundIndex === 0) {
        fixtures.push({
          id: `sc-${seasonIndex}-${cup.id}-${roundNum}-${seq++}`,
          cupId: cup.id,
          round: roundNum,
          stage: 'group',
          groupIndex: group.index,
          homeId: teams[0],
          awayId: teams[1],
          kickoffAt,
          played: false,
        })
      }
      continue
    }
    if (teams.length === 3) {
      // 3 队单循环：每队 1 主 1 客 1 轮空
      const triples: readonly [number, number, number][] = [
        [1, 2, 0], // B vs C, A bye
        [2, 0, 1], // C vs A, B bye
        [0, 1, 2], // A vs B, C bye
      ]
      const [h, a, byeIdx] = triples[groupRoundIndex % 3]
      byes.push(teams[byeIdx])
      fixtures.push({
        id: `sc-${seasonIndex}-${cup.id}-${roundNum}-${seq++}`,
        cupId: cup.id,
        round: roundNum,
        stage: 'group',
        groupIndex: group.index,
        homeId: teams[h],
        awayId: teams[a],
        kickoffAt,
        played: false,
      })
      continue
    }
    if (teams.length === 4) {
      const pairings = GROUP_PAIRINGS[groupRoundIndex % GROUP_PAIRINGS.length]
      for (const [homeSlot, awaySlot] of pairings) {
        fixtures.push({
          id: `sc-${seasonIndex}-${cup.id}-${roundNum}-${seq++}`,
          cupId: cup.id,
          round: roundNum,
          stage: 'group',
          groupIndex: group.index,
          homeId: teams[homeSlot],
          awayId: teams[awaySlot],
          kickoffAt,
          played: false,
        })
      }
      continue
    }
    // 5+ 队采用圆桌轮转法前 3 轮（瑞士轮节奏，每队每轮最多 1 场不重复对阵）
    const padded: (string | null)[] = teams.length % 2 === 0 ? [...teams] : [...teams, null]
    const n = padded.length
    const rotated = [padded[0], ...padded.slice(1)]
    for (let step = 0; step < groupRoundIndex; step++) {
      const last = rotated.pop()!
      rotated.splice(1, 0, last)
    }
    for (let i = 0; i < n / 2; i++) {
      const a = rotated[i]
      const b = rotated[n - 1 - i]
      if (!a && b) { byes.push(b); continue }
      if (!b && a) { byes.push(a); continue }
      if (!a || !b) continue
      const swap = (groupRoundIndex + i) % 2 === 1
      fixtures.push({
        id: `sc-${seasonIndex}-${cup.id}-${roundNum}-${seq++}`,
        cupId: cup.id,
        round: roundNum,
        stage: 'group',
        groupIndex: group.index,
        homeId: swap ? b : a,
        awayId: swap ? a : b,
        kickoffAt,
        played: false,
      })
    }
  }
  return {
    round: roundNum,
    kickoffAt,
    stage: 'group',
    byes,
    fixtures,
    ...(cup.environments?.[roundNum - 1] ? { environment: structuredClone(cup.environments[roundNum - 1]!) } : {}),
  }
}

/** 常规赛 38 轮全部公布后，在赛后 16 小时休整期内排期正式实时升级杯。 */
export function planPromotionCup(world: WorldState, seed: number, now: number): SeasonCup | undefined {
  if (!Number.isFinite(now)) return undefined
  if (completedWorldRound(world) < 38) return undefined
  if (world.seasonCups?.seasonIndex === world.seasonIndex && world.seasonCups.cups.some(cup => cup.id === 'promotion')) {
    return undefined
  }
  const { champions, qualifierPairs, entrants, spots } = promotionCupQualifiers(world)
  if (entrants.length < 4) return undefined
  const hasQualifierRound = qualifierPairs.length > 0
  const totalRounds = promotionCupRoundCount(champions.length, qualifierPairs.length)
  const dates = collectPromotionCupSlots(world, now, totalRounds)
  if (dates.length < totalRounds) return undefined
  const kickoffAt = dates[0]
  if (!hasQualifierRound) {
    const groups = buildPromotionGroups(champions, seed)
    const cup: SeasonCup = { id: 'promotion', name: SEASON_CUP_NAMES.promotion, entrants, dates, rounds: [], groups, promotedIds: [] }
    ensureCupEnvironments(cup, world, seed)
    cup.rounds.push(makePromotionGroupRound(cup, world.seasonIndex, 1, 0))
    return cup
  }
  const round1: SeasonCupRound = {
    round: 1,
    kickoffAt,
    stage: 'knockout',
    byes: champions,
    fixtures: qualifierPairs.map((pair, index) => ({
      id: `sc-${world.seasonIndex}-promotion-1-${index + 1}`,
      cupId: 'promotion',
      round: 1,
      stage: 'knockout',
      homeId: pair.homeId,
      awayId: pair.awayId,
      kickoffAt,
      played: false,
    })),
  }
  void spots
  const cup: SeasonCup = {
    id: 'promotion',
    name: SEASON_CUP_NAMES.promotion,
    entrants,
    dates,
    rounds: [round1],
    promotedIds: [],
  }
  ensureCupEnvironments(cup, world, seed)
  const firstEnvironment = cup.environments?.[0]
  if (firstEnvironment) round1.environment = structuredClone(firstEnvironment)
  return cup
}

/** 双区精英联赛两区第 2 名主客场两回合附加赛资格：常规赛成绩较优者享次回合主场优势（先客后主）。 */
export type D1PromotionQualifiers = {
  /** 首回合主队（常规赛成绩次优） */
  leg1HomeId: string
  /** 首回合客队 / 次回合主队（常规赛成绩较优） */
  leg1AwayId: string
  /** 参赛两队：[首回合主队, 次回合主队] */
  entrants: [string, string]
  seeded: { divisionId: string; row: SeasonTableRow }
  unseeded: { divisionId: string; row: SeasonTableRow }
}

export function d1PromotionQualifiers(world: WorldState, throughRound?: number): D1PromotionQualifiers | undefined {
  const d1Divs = world.divisions
    .filter((division) => division.tier === 'division1')
    .sort((a, b) => (a.divisionId ?? '').localeCompare(b.divisionId ?? ''))
  if (d1Divs.length < 2) return undefined
  const names = new Map(world.clubs.map(club => [club.id, club.name]))
  const seconds: { divisionId: string; row: SeasonTableRow }[] = []
  for (const division of d1Divs) {
    const table = throughRound === undefined && division.finished && division.table.length >= 2
      ? division.table
      : division.clubIds?.length
        ? computeWorldTable(division.clubIds, throughRound === undefined ? division.fixtures : division.fixtures.filter(fixture => fixture.round <= throughRound), names)
        : division.table
    if (table[1]) seconds.push({ divisionId: division.divisionId ?? 'division1', row: table[1] })
  }
  if (seconds.length < 2) return undefined
  seconds.sort((a, b) =>
    b.row.points - a.row.points
    || (b.row.gf - b.row.ga) - (a.row.gf - a.row.ga)
    || b.row.gf - a.row.gf
    || a.row.teamId.localeCompare(b.row.teamId, 'en'),
  )
  const seeded = seconds[0]
  const unseeded = seconds[1]
  return {
    leg1HomeId: unseeded.row.teamId,
    leg1AwayId: seeded.row.teamId,
    entrants: [unseeded.row.teamId, seeded.row.teamId],
    seeded,
    unseeded,
  }
}

/** 常规赛 38 轮全部公布后，为双区精英联赛两区第 2 名排期赛后主客场两回合升级附加赛。 */
export function planD1PromotionCup(world: WorldState, seed: number, now: number): SeasonCup | undefined {
  if (!Number.isFinite(now)) return undefined
  if (!hasDualD1(world)) return undefined
  if (completedWorldRound(world) < 38) return undefined
  if (world.seasonCups?.seasonIndex === world.seasonIndex && world.seasonCups.cups.some(cup => cup.id === 'd1-promotion')) {
    return undefined
  }
  const qual = d1PromotionQualifiers(world)
  if (!qual) return undefined
  const dates = collectPromotionCupSlots(world, now, 2)
  if (dates.length < 2) return undefined
  const cup: SeasonCup = {
    id: 'd1-promotion',
    name: SEASON_CUP_NAMES['d1-promotion'],
    entrants: [...qual.entrants],
    dates,
    rounds: [],
    promotedIds: [],
  }
  ensureCupEnvironments(cup, world, seed)
  cup.rounds.push(makeFixedKnockoutRound(cup, world.seasonIndex, 1, [{ homeId: qual.leg1HomeId, awayId: qual.leg1AwayId }], 1))
  return cup
}

/** 把实时升级杯与精英升级附加赛状态同步回 world.promotionPlayoff，供换季升降级与世界页读取。 */
export function syncPromotionPlayoffFromCup(world: WorldState): boolean {
  const cups = world.seasonCups?.seasonIndex === world.seasonIndex ? world.seasonCups.cups : undefined
  const cup = cups?.find(item => item.id === 'promotion')
  const d1Cup = cups?.find(item => item.id === 'd1-promotion')
  if (!cup && !d1Cup) return false
  const d1Playoff: D1PromotionPlayoff | undefined = d1Cup && d1Cup.entrants.length >= 2
    ? {
        teams: [d1Cup.entrants[0], d1Cup.entrants[1]],
        matches: d1Cup.rounds.flatMap(round => round.fixtures.map(fixture => ({
          id: fixture.id,
          stage: (round.leg === 1 ? 'd1-leg1' : 'd1-leg2') as 'd1-leg1' | 'd1-leg2',
          homeId: fixture.homeId,
          awayId: fixture.awayId,
          ...(fixture.played && fixture.score ? { score: { ...fixture.score } } : {}),
          ...(fixture.played && fixture.shootout ? { shootout: { ...fixture.shootout } } : {}),
        }))),
        ...(d1Cup.championId ? { winnerId: d1Cup.championId } : {}),
        finished: !!d1Cup.championId,
      }
    : undefined
  if (!cup) {
    const existing = world.promotionPlayoff?.seasonIndex === world.seasonIndex ? world.promotionPlayoff : undefined
    world.promotionPlayoff = {
      seasonIndex: world.seasonIndex,
      teams: existing?.teams ?? [],
      matches: existing?.matches ?? [],
      promoted: existing?.promoted ?? [],
      finished: existing?.finished ?? false,
      ...(existing?.groups?.length ? { groups: existing.groups } : {}),
      ...(existing?.runnerUps?.length ? { runnerUps: existing.runnerUps } : {}),
      ...(d1Playoff ? { d1Playoff } : {}),
    }
    return true
  }
  const matches = cup.rounds.flatMap(round => round.fixtures.map(fixture => ({
    id: fixture.id,
    stage: (round.round === 1 ? 'qualifier' : round.stage === 'group' ? 'group' : 'final') as 'qualifier' | 'group' | 'final',
    homeId: fixture.homeId,
    awayId: fixture.awayId,
    ...(fixture.played && fixture.score ? { score: { ...fixture.score } } : {}),
    ...(fixture.played && fixture.shootout ? { shootout: { ...fixture.shootout } } : {}),
  })))
  const groups = cup.groups?.map(group =>
    cup.rounds
      .filter(round => round.stage === 'group')
      .flatMap(round => round.fixtures)
      .filter(fixture => fixture.groupIndex === group.index)
      .map(fixture => fixture.id),
  )
  const finalRound = cup.groups?.length ? cup.rounds.find(round => round.round > 1 && round.stage === 'knockout') : undefined
  const runnerUps = finalRound?.fixtures.length ? finalRound.fixtures.flatMap(f => [f.homeId, f.awayId]) : undefined
  world.promotionPlayoff = {
    seasonIndex: world.seasonIndex,
    teams: [...cup.entrants],
    matches,
    promoted: [...(cup.promotedIds ?? [])],
    finished: !!cup.championId,
    ...(groups?.length ? { groups } : {}),
    ...(runnerUps?.length ? { runnerUps } : {}),
    ...(d1Playoff ? { d1Playoff } : {}),
  }
  return true
}

/** 判断当前赛季是否可以滚入下赛季：常规赛全部完赛，且已到休整结束时刻，或实时升级杯（含双区精英升级附加赛及本季其余杯赛）已全部完赛公布。 */
export function isSeasonRolloverReady(world: WorldState, now: number): boolean {
  if (!world.divisions.length) return false
  if (world.divisions.some((division) => division.fixtures.some((fixture) => !fixture.played))) return false
  if (now >= seasonEndAt(world.seasonStartedAt, world.clockShift)) return true
  const cups = world.seasonCups?.seasonIndex === world.seasonIndex ? world.seasonCups.cups : null
  if (!cups) return false
  const promotion = cups.find((cup) => cup.id === 'promotion')
  if (!promotion || !promotion.championId) return false
  if (hasDualD1(world)) {
    const d1Promotion = cups.find((cup) => cup.id === 'd1-promotion')
    if (!d1Promotion || !d1Promotion.championId) return false
  }
  return cups.every((cup) => !!cup.championId && cup.rounds.every((round) => round.fixtures.every((fixture) => fixture.played)))
}

/** 提交杯赛计划；允许从“仅提前规划传奇杯”安全合并补齐第 6 轮后的 4 项常规杯赛，但绝不覆盖已规划完成的常规杯赛。 */
export function applySeasonCupPlan(world: WorldState, plan: SeasonCups): void {
  if (plan.seasonIndex !== world.seasonIndex) throw new Error('杯赛计划与赛季不一致')
  if (world.seasonCups) {
    const existingHasCore = CORE_SEASON_CUP_IDS.every(id => world.seasonCups!.cups.some(cup => cup.id === id))
    if (existingHasCore) throw new Error('杯赛计划与赛季不一致')
  }
  const rounds = new Set(plan.delayedLeagueRounds)
  for (const division of world.divisions) for (const fixture of division.fixtures) {
    if (rounds.has(fixture.round) && (fixture.played || !Number.isFinite(fixture.kickoffAt))) throw new Error('不能修改已赛或缺少开球时间的联赛')
  }
  for (const division of world.divisions) for (const fixture of division.fixtures) if (rounds.has(fixture.round)) {
    fixture.kickoffAt! += CUP_OFFSET
    fixture.gameDay = Math.max(0, Math.floor((fixture.kickoffAt! - division.startedAt) / GAME_DAY_MS))
  }
  world.seasonCups = structuredClone(plan)
}

/** 赛程迁移时重排进行中赛季杯赛的未赛轮次，保留已完赛轮次与对阵结果。 */
export function rescheduleActiveSeasonCups(world: WorldState, now: number): boolean {
  const cups = world.seasonCups
  if (!cups || cups.seasonIndex !== world.seasonIndex) return false
  cups.delayedLeagueRounds = []
  const doneOf = (cup: SeasonCup): number => {
    let done = 0
    for (const round of cup.rounds) {
      if (round.fixtures.length > 0 && round.fixtures.some(f => !f.played)) break
      done++
    }
    return done
  }
  const tierCups = cups.cups.filter(cup => cup.id !== 'cross' && cup.id !== 'legend' && !isPromotionCupId(cup.id))
  const crossCup = cups.cups.find(cup => cup.id === 'cross')
  const legendCup = cups.cups.find(cup => cup.id === 'legend')
  const tierNeed = Math.max(0, ...tierCups.map(cup => cup.dates.length - doneOf(cup)))
  const crossNeed = crossCup ? Math.max(0, crossCup.dates.length - doneOf(crossCup)) : 0
  const legendNeed = legendCup ? Math.max(0, legendCup.dates.length - doneOf(legendCup)) : 0
  if (tierNeed + crossNeed + legendNeed <= 0) return false

  let legendDays: number[] = []
  if (legendCup && legendNeed > 0) {
    const legendDoneDates = new Set(legendCup.dates.slice(0, doneOf(legendCup)))
    legendDays = collectLegendCupSlots(world, now, legendNeed, legendDoneDates)
    if (legendDays.length < legendNeed) return false
  }
  const reservedByLegend = new Set([
    ...(legendCup ? legendCup.dates.slice(0, doneOf(legendCup)) : []),
    ...legendDays,
  ])
  const coreNeed = tierNeed + crossNeed
  let tierDays: number[] = []
  let crossDays: number[] = []
  if (coreNeed > 0) {
    const slots = allocateCoreCupSlots(world, Math.max(SEASON_CUP_QUALIFICATION_ROUND + 1, completedWorldRound(world) + 1), now, tierNeed, crossNeed, reservedByLegend, crossCup?.crossFormatVersion === 1, crossCup ? crossCup.dates[doneOf(crossCup) - 1] : undefined)
    if (!slots) return false
    tierDays = slots.tierDays
    crossDays = slots.crossDays
  }
  for (const cup of cups.cups) {
    if (isPromotionCupId(cup.id)) continue
    const done = doneOf(cup)
    const pool = cup.id === 'cross' ? crossDays : cup.id === 'legend' ? legendDays : tierDays
    for (let index = done; index < cup.dates.length; index++) {
      const nextDate = pool[index - done]
      if (!Number.isFinite(nextDate)) continue
      cup.dates[index] = nextDate
      const round = cup.rounds[index]
      if (round && round.fixtures.every(fixture => !fixture.played)) {
        round.kickoffAt = nextDate
        for (const fixture of round.fixtures) fixture.kickoffAt = nextDate
      }
    }
  }
  return true
}

/** 本轮全部公开后产生下一轮；仅赛事发布者可调用。 */
export function advanceSeasonCup(cup: SeasonCup, seasonIndex: number, seed: number): void {
  if (cup.championId) return
  const current = cup.rounds.at(-1)
  if (!current) return
  if (cup.id === 'd1-promotion') {
    if (current.leg === 1) {
      if (current.fixtures.some(fixture => !fixture.played || !fixture.score)) return
      if (!cup.dates[current.round]) throw new Error('精英升级附加赛缺少次回合时间')
      const leg2 = current.fixtures.map(fixture => ({
        homeId: fixture.awayId,
        awayId: fixture.homeId,
        aggregateOffset: { home: fixture.score!.away, away: fixture.score!.home },
      }))
      cup.rounds.push(makeFixedKnockoutRound(cup, seasonIndex, current.round + 1, leg2, 2))
      return
    }
    if (current.fixtures.some(fixture => !fixture.played || !fixture.winnerId)) return
    const winnerId = current.fixtures[0]?.winnerId
    if (winnerId) {
      cup.promotedIds = [winnerId]
      cup.championId = winnerId
    }
    return
  }
  if (cup.id === 'promotion') {
    if (!cup.groups?.length) {
      if (current.fixtures.some(fixture => !fixture.played || !fixture.winnerId)) return
      const qualified = [...current.byes, ...current.fixtures.map(fixture => fixture.winnerId!)]
      cup.groups = buildPromotionGroups(qualified, seed)
      if (!cup.dates[current.round]) throw new Error('升级杯缺少小组赛时间')
      cup.rounds.push(makePromotionGroupRound(cup, seasonIndex, current.round + 1, 0))
      return
    }
    if (current.stage === 'group') {
      if (current.fixtures.some(fixture => !fixture.played || !fixture.score)) return
      refreshSeasonCupGroups(cup, seed)
      const groupRoundsDone = cup.rounds.filter(round => round.stage === 'group').length
      const hasQualifier = cup.rounds[0]?.stage !== 'group'
      const totalGroupRounds = Math.max(1, cup.dates.length - (hasQualifier ? 2 : 1))
      if (!cup.dates[current.round]) throw new Error('升级杯缺少下一轮时间')
      if (groupRoundsDone < totalGroupRounds) {
        cup.rounds.push(makePromotionGroupRound(cup, seasonIndex, current.round + 1, groupRoundsDone))
        return
      }
      const winners = cup.groups.map(group => group.table[0]?.teamId).filter((id): id is string => !!id)
      const runnerUps = cup.groups.map(group => group.table[1]?.teamId).filter((id): id is string => !!id)
      const thirds = cup.groups.map(group => group.table[2]?.teamId).filter((id): id is string => !!id)
      cup.promotedIds = [...winners]
      if (cup.groups.length === 3 && runnerUps.length === 3 && thirds.length === 3) {
        // 6 席模式：3 个小组第 1 直接升级，A2 vs B3、B2 vs C3、C2 vs A3 三场单败决出最后 3 席
        cup.rounds.push(makeFixedKnockoutRound(cup, seasonIndex, current.round + 1, [
          { homeId: runnerUps[0], awayId: thirds[1] },
          { homeId: runnerUps[1], awayId: thirds[2] },
          { homeId: runnerUps[2], awayId: thirds[0] },
        ]))
      } else if (runnerUps.length >= 2) {
        cup.rounds.push(makeFixedKnockoutRound(cup, seasonIndex, current.round + 1, [{ homeId: runnerUps[0], awayId: runnerUps[1] }]))
      } else {
        const cap = cup.groups.length === 3 ? 6 : 3
        cup.promotedIds = [...new Set([...winners, ...runnerUps])].slice(0, cap)
        cup.championId = cup.promotedIds[0]
      }
      return
    }
    if (current.fixtures.some(fixture => !fixture.played || !fixture.winnerId)) return
    const playoffWinners = current.fixtures.map(fixture => fixture.winnerId!).filter((id): id is string => !!id)
    const basePromoted = cup.promotedIds?.length
      ? cup.promotedIds
      : (cup.groups ?? []).map(group => group.table[0]?.teamId).filter((id): id is string => !!id)
    const cap = (cup.groups?.length ?? 2) === 3 ? 6 : 3
    cup.promotedIds = [...new Set([...basePromoted, ...playoffWinners])].slice(0, cap)
    cup.championId = cup.promotedIds[0]
    return
  }
  if (cup.groups?.length) {
    if (current.stage === 'group') {
      if (current.fixtures.some(fixture => !fixture.played || !fixture.score)) return
      refreshSeasonCupGroups(cup, seed)
      if (!cup.dates[current.round]) throw new Error('杯赛缺少下一轮时间')
      if (current.round < LEGEND_GROUP_ROUNDS) {
        cup.rounds.push(makeFourTeamGroupRound(cup, seasonIndex, current.round + 1))
        return
      }
      // 首轮淘汰赛：小组第 2 先主场，小组第 1 享次回合主场优势。
      const firstLeg = groupedCupKnockoutSlots(cup).map(([g1, r1, g2, r2]) => ({
        homeId: cup.groups![g2].table[r2].teamId,
        awayId: cup.groups![g1].table[r1].teamId,
      }))
      cup.rounds.push(makeFixedKnockoutRound(cup, seasonIndex, current.round + 1, firstLeg, 1))
      return
    }
    if (current.leg === 1) {
      if (current.fixtures.some(fixture => !fixture.played || !fixture.score)) return
      if (!cup.dates[current.round]) throw new Error('杯赛缺少下一轮时间')
      // 次回合主客对调，按本场主客方向写入首回合进球偏移；不计客场进球加权。
      const leg2 = current.fixtures.map(fixture => ({
        homeId: fixture.awayId,
        awayId: fixture.homeId,
        aggregateOffset: { home: fixture.score!.away, away: fixture.score!.home },
      }))
      cup.rounds.push(makeFixedKnockoutRound(cup, seasonIndex, current.round + 1, leg2, 2))
      return
    }
    if (current.fixtures.some(fixture => !fixture.played || !fixture.winnerId)) return
    const winners = current.fixtures.map(fixture => fixture.winnerId!)
    if (winners.length === 1) { cup.championId = winners[0]; return }
    if (!cup.dates[current.round]) throw new Error('杯赛缺少下一轮时间')
    const pairs: { homeId: string; awayId: string }[] = []
    for (let i = 0; i < winners.length; i += 2) pairs.push({ homeId: winners[i], awayId: winners[i + 1] })
    // 决赛单场决胜（无 leg）；半决赛及以上多场轮次踢主客场两回合（先生成首回合 leg: 1）
    const nextLeg = pairs.length === 1 ? undefined : 1
    cup.rounds.push(makeFixedKnockoutRound(cup, seasonIndex, current.round + 1, pairs, nextLeg))
    return
  }
  if (current.fixtures.some(fixture => !fixture.played || !fixture.winnerId)) return
  const winners = [...current.byes, ...current.fixtures.map(fixture => fixture.winnerId!)]
  if (winners.length === 1) { cup.championId = winners[0]; return }
  if (!cup.dates[current.round]) throw new Error('杯赛缺少下一轮时间')
  cup.rounds.push(makeRound(cup, seasonIndex, current.round + 1, winners, seed))
}

export type ClubCupHonors = {
  /** 传奇杯夺冠赛季号列表（升序，不含非正式联赛的特邀历史模板队）。 */
  legendSeasons: number[]
  /** 星联杯夺冠赛季号列表（升序，包含 S2 及后续赛季记录）。 */
  crossSeasons: number[]
}

const EMPTY_CLUB_CUP_HONORS: ClubCupHonors = Object.freeze({ legendSeasons: [], crossSeasons: [] }) as ClubCupHonors

function resolvedCupChampionId(cup: Pick<SeasonCup, 'championId' | 'rounds'>): string | undefined {
  if (cup.championId) return cup.championId
  const lastRound = cup.rounds.at(-1)
  if (lastRound?.fixtures.length === 1 && lastRound.fixtures[0].played) {
    return lastRound.fixtures[0].winnerId
  }
  return undefined
}

/**
 * 汇总每支正式俱乐部历史上获得的「传奇杯」与「星联杯」夺冠赛季列表：
 * - 传奇杯（legend）仅授予正常联赛俱乐部，严格排除特邀生成的临时传奇队（lcup-*）；
 * - 星联杯（cross）从 world.seasonCupHistory（含 S2）与当前 seasonCups 读取，并对玩家自己的 trophy 记录做兜底补全。
 */
export function clubCupHonorsMap(
  world: Pick<WorldState, 'clubs' | 'seasonCups' | 'seasonCupHistory'> | undefined,
  options: { ownClubId?: string; playerTrophies?: ReadonlyArray<Pick<TrophyRecord, 'cupId' | 'seasonIndex'>> } = {},
): Map<string, ClubCupHonors> {
  const result = new Map<string, { legend: Set<number>; cross: Set<number> }>()
  const leagueClubIds = new Set<string>(['player'])
  const ownIds = new Set<string>(['player'])
  for (const club of world?.clubs ?? []) {
    leagueClubIds.add(club.id)
    if (club.squadKey) leagueClubIds.add(club.squadKey)
    if (club.id === 'player' && club.squadKey) ownIds.add(club.squadKey)
  }
  if (options.ownClubId) ownIds.add(options.ownClubId)

  const recordToKey = (key: string, kind: 'legend' | 'cross', seasonIndex: number) => {
    let entry = result.get(key)
    if (!entry) {
      entry = { legend: new Set<number>(), cross: new Set<number>() }
      result.set(key, entry)
    }
    entry[kind].add(seasonIndex)
  }

  const addHonor = (rawClubId: string, kind: 'legend' | 'cross', seasonIndex: number) => {
    if (!rawClubId || !Number.isInteger(seasonIndex) || seasonIndex <= 0) return
    if (isLegendCupTeamId(rawClubId)) return
    if (kind === 'legend' && !leagueClubIds.has(rawClubId)) return
    if (ownIds.has(rawClubId)) {
      for (const alias of ownIds) recordToKey(alias, kind, seasonIndex)
    } else {
      recordToKey(rawClubId, kind, seasonIndex)
    }
  }

  const cupSeasons: SeasonCups[] = [
    ...(world?.seasonCupHistory ?? []),
    ...(world?.seasonCups ? [world.seasonCups] : []),
  ]
  for (const sc of cupSeasons) {
    if (!sc || !Number.isInteger(sc.seasonIndex)) continue
    for (const cup of sc.cups ?? []) {
      if (cup.id !== 'legend' && cup.id !== 'cross') continue
      const champId = resolvedCupChampionId(cup)
      if (champId) addHonor(champId, cup.id, sc.seasonIndex)
    }
  }

  for (const trophy of options.playerTrophies ?? []) {
    if (trophy.cupId === 'season-legend') addHonor('player', 'legend', trophy.seasonIndex)
    else if (trophy.cupId === 'season-cross') addHonor('player', 'cross', trophy.seasonIndex)
  }

  const finalized = new Map<string, ClubCupHonors>()
  for (const [id, sets] of result) {
    finalized.set(id, {
      legendSeasons: [...sets.legend].sort((a, b) => a - b),
      crossSeasons: [...sets.cross].sort((a, b) => a - b),
    })
  }
  return finalized
}

type HonorsCacheEntry = {
  seasonCups: WorldState['seasonCups']
  seasonCupHistory: WorldState['seasonCupHistory']
  clubsLength: number
  playerSquadKey?: string
  playerTrophies?: TrophyRecord[]
  ownClubId?: string
  map: Map<string, ClubCupHonors>
}

const worldHonorsCache = new WeakMap<WorldState, HonorsCacheEntry>()

export function clubCupHonorsFor(
  game: Pick<GameState, 'world' | 'pve'> | undefined,
  clubId: string,
  ownClubId?: string,
): ClubCupHonors {
  if (!clubId || isLegendCupTeamId(clubId)) return EMPTY_CLUB_CUP_HONORS
  const world = game?.world
  const trophies = game?.pve?.trophies
  if (!world) {
    if (!trophies?.length || clubId !== 'player') return EMPTY_CLUB_CUP_HONORS
    return clubCupHonorsMap(undefined, { ownClubId, playerTrophies: trophies }).get(clubId) ?? EMPTY_CLUB_CUP_HONORS
  }
  const squadKey = world.clubs.find(c => c.id === 'player')?.squadKey
  const cached = worldHonorsCache.get(world)
  if (
    cached &&
    cached.seasonCups === world.seasonCups &&
    cached.seasonCupHistory === world.seasonCupHistory &&
    cached.clubsLength === world.clubs.length &&
    cached.playerSquadKey === squadKey &&
    cached.playerTrophies === trophies &&
    cached.ownClubId === ownClubId
  ) {
    return cached.map.get(clubId) ?? EMPTY_CLUB_CUP_HONORS
  }
  const map = clubCupHonorsMap(world, { ownClubId, playerTrophies: trophies })
  worldHonorsCache.set(world, {
    seasonCups: world.seasonCups,
    seasonCupHistory: world.seasonCupHistory,
    clubsLength: world.clubs.length,
    playerSquadKey: squadKey,
    playerTrophies: trophies,
    ownClubId,
    map,
  })
  return map.get(clubId) ?? EMPTY_CLUB_CUP_HONORS
}

export type SeasonCupChampionEntry = {
  seasonIndex: number
  championId: string
}

/** 查询指定杯赛（不含升级杯）各赛季的历届冠军球队，按赛季倒序排列。 */
export function seasonCupChampions(
  game: Pick<GameState, 'world' | 'pve'> | undefined,
  cupId: SeasonCupId,
  ownId?: string,
): SeasonCupChampionEntry[] {
  if (isPromotionCupId(cupId)) return []
  const world = game?.world
  const bySeason = new Map<number, string>()
  const cupSeasons: SeasonCups[] = [
    ...(world?.seasonCupHistory ?? []),
    ...(world?.seasonCups ? [world.seasonCups] : []),
  ]
  for (const sc of cupSeasons) {
    if (!sc || !Number.isInteger(sc.seasonIndex) || sc.seasonIndex <= 0) continue
    const cup = sc.cups?.find((item) => item.id === cupId)
    if (!cup) continue
    const champId = resolvedCupChampionId(cup)
    if (champId) bySeason.set(sc.seasonIndex, champId)
  }

  const playerFallbackId = ownId ?? world?.clubs.find((c) => c.id === 'player')?.squadKey ?? 'player'
  const targetTrophyCupId = `season-${cupId}`
  for (const trophy of game?.pve?.trophies ?? []) {
    if (trophy.cupId !== targetTrophyCupId) continue
    if (!Number.isInteger(trophy.seasonIndex) || trophy.seasonIndex <= 0) continue
    if (!bySeason.has(trophy.seasonIndex)) {
      bySeason.set(trophy.seasonIndex, playerFallbackId)
    }
  }

  return [...bySeason.entries()]
    .map(([seasonIndex, championId]) => ({ seasonIndex, championId }))
    .sort((a, b) => b.seasonIndex - a.seasonIndex)
}
