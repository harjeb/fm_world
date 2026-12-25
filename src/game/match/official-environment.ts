/**
 * S5 起正式比赛（联赛 / 俱乐部赛季杯 / 经典国家队杯）的天气、场地与风排期。
 *
 * 规则见 docs/s5-official-environment-rules.md。要点：
 * 1. 只负责「哪一轮用什么环境」，物理、场地适应和效果边界全部复用
 *    `match/environment.ts`（不复制引擎公式，不新增射门/点球风偏）；
 * 2. 联赛每个赛区固定 38 轮、13 轮异常（春 3 / 夏 3 / 秋 3 / 冬 4），
 *    同赛区同轮所有比赛共用一套环境；不同赛区独立；
 * 3. 杯赛按预定比赛档位（轮/回合）排期，同一档位所有比赛（含跨赛区）共用环境；
 * 4. 经典国家队杯 7 轮固定 2 轮异常，决赛标准；同一轮所有分桌共用环境，
 *    种子不包含分桌 ID，因此签表确定前就能公布；
 * 5. 排期只由 世界种子 + 赛季号 + 赛事 + 赛区/档位 + 排期版本 决定，
 *    不含系统时间、请求顺序或比赛引擎 RNG；生成后保存完整快照，改期/重启不重抽。
 */
import { roundsKickedOff } from '../calendar.ts'
import { WIND_DIRECTIONS } from '../penalty/environment.ts'
import { derivedRng } from '../rng.ts'
import {
  MATCH_ENVIRONMENT_VERSION,
  TEMPERATURE_MIN_SEASON,
  formatTemperatureText,
  matchEnvironmentPhysics,
  temperatureBandOf,
  type MatchEnvironment,
  type SurfaceId,
  type WeatherId,
  type WindCompass,
} from './environment.ts'
import type { SeasonState, WorldState } from '../types.ts'

/** 从这一赛季开始，正式比赛使用固定环境排期。 */
export const OFFICIAL_ENVIRONMENT_MIN_SEASON = 5
/** 排期规则版本：调整轮次分布、组合池或种子时递增；已生成的排期按快照继续使用。 */
export const OFFICIAL_ENVIRONMENT_SCHEDULE_VERSION = 1
export const OFFICIAL_LEAGUE_ROUNDS = 38
export const OFFICIAL_LEAGUE_ANOMALY_ROUNDS = 13
/** 正式赛最高风档：沿用 PvE 无尽之路当前的 11 m/s，不引入练习场的更高档。 */
export const OFFICIAL_GALE_WIND_SPEED = 11

export type LeagueEnvironmentPlan = {
  version: 1
  scheduleVersion: number
  seasonIndex: number
  divisionId: string
  /** 第 1–38 轮，索引 0 = 第 1 轮；标准轮也保存完整环境。 */
  rounds: MatchEnvironment[]
  anomalyRounds: number[]
  galeRounds: number[]
}

export type OfficialSeason = Pick<SeasonState, 'index' | 'startedAt'> & { clockShift?: number }

const COMPASS: readonly WindCompass[] = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
const DIRECTION_SIDE: Record<WindCompass, string> = { N: '北', NE: '东北', E: '东', SE: '东南', S: '南', SW: '西南', W: '西', NW: '西北' }
const WIND_TOWARD: Record<WindCompass, string> = { N: '南', NE: '西南', E: '西', SE: '西北', S: '北', SW: '东北', W: '东', NW: '东南' }

const OFFICIAL_WEATHER_LABELS: Record<WeatherId, string> = {
  clear: '晴天',
  rain: '降雨',
  snow: '降雪',
  sandstorm: '扬沙',
}
const OFFICIAL_SURFACE_LABELS: Record<SurfaceId, string> = {
  grass: '标准草皮',
  mud: '泥泞草地',
  snow: '积雪球场',
  sand: '松软沙地',
}

type PhaseId = 'spring' | 'summer' | 'autumn' | 'winter'
type Phase = { id: PhaseId; from: number; to: number; anomalies: number }

/** 春夏秋冬按联赛赛程进度划分，不绑定现实月份。 */
export const OFFICIAL_LEAGUE_PHASES: readonly Phase[] = [
  { id: 'spring', from: 1, to: 10, anomalies: 3 },
  { id: 'summer', from: 11, to: 19, anomalies: 3 },
  { id: 'autumn', from: 20, to: 29, anomalies: 3 },
  { id: 'winter', from: 30, to: 38, anomalies: 4 },
]

export function leaguePhaseForRound(round: number): Phase {
  const value = Math.max(1, Math.min(OFFICIAL_LEAGUE_ROUNDS, Math.round(round)))
  return OFFICIAL_LEAGUE_PHASES.find((phase) => value >= phase.from && value <= phase.to) ?? OFFICIAL_LEAGUE_PHASES[0]!
}

function standardOfficialEnvironment(id: string, competitionLabel: string, temperature?: number): MatchEnvironment {
  const tempText = formatTemperatureText(temperature)
  return {
    version: MATCH_ENVIRONMENT_VERSION,
    id,
    label: '标准晴天',
    subtitle: `晴天 · 标准草皮 · 无风${tempText ? ` · ${tempText}` : ''}（${competitionLabel}）`,
    windDir: 'S',
    windSpeed: 0,
    weather: 'clear',
    surface: 'grass',
    ...(temperature !== undefined ? { temperature } : {}),
  }
}

function officialEnvironment(
  id: string,
  weather: WeatherId,
  surface: SurfaceId,
  windDir: WindCompass,
  windSpeed: number,
  temperature?: number,
): MatchEnvironment {
  const direction = windSpeed > 0.1 ? WIND_DIRECTIONS[windDir].label : '无风'
  const wind = windSpeed > 0.1 ? `${direction} ${Math.round(windSpeed)}m/s` : '无风'
  const tempText = formatTemperatureText(temperature)
  // 晴天 + 泥地 = 雨后泥地，避免玩家误读成「边下雨边泥地」。
  const condition = weather === 'clear' && surface === 'mud'
    ? '雨后泥地'
    : `${OFFICIAL_WEATHER_LABELS[weather]} · ${OFFICIAL_SURFACE_LABELS[surface]}`
  return {
    version: MATCH_ENVIRONMENT_VERSION,
    id,
    label: condition,
    subtitle: `${condition} · ${wind}${tempText ? ` · ${tempText}` : ''}`,
    windDir,
    windSpeed,
    weather,
    surface,
    ...(temperature !== undefined ? { temperature } : {}),
  }
}

/** S6+ 正式比赛按春夏秋冬阶段与当轮天气/场地生成确定性气温（整数 °C）。 */
function pickPhaseTemperature(
  rng: { int(max: number): number },
  phase: PhaseId,
  weather: WeatherId,
  surface: SurfaceId,
): number {
  const between = (min: number, max: number) => min + rng.int(max - min + 1)
  if (weather === 'snow' || surface === 'snow') return between(-6, 0)
  if (weather === 'sandstorm') return between(31, 37)
  const roll = rng.int(100)
  if (phase === 'spring') {
    if (weather === 'rain') return between(11, 18)
    if (roll < 15) return between(4, 8)
    if (roll < 30) return between(25, 27)
    return between(13, 21)
  }
  if (phase === 'summer') {
    if (weather === 'rain') return between(20, 26)
    if (surface === 'sand') return between(29, 36)
    if (roll < 35) return between(32, 37)
    if (roll < 80) return between(26, 31)
    return between(21, 24)
  }
  if (phase === 'autumn') {
    if (weather === 'rain') return between(8, 16)
    if (roll < 25) return between(3, 8)
    if (roll < 40) return between(25, 28)
    return between(12, 20)
  }
  // winter
  if (roll < 25) return between(-5, 0)
  if (roll < 85) return between(1, 8)
  return between(9, 12)
}

/** 从排好的候选里枚举组合；phase 最多 10 轮，组合数很小。 */
function combinations(rounds: readonly number[], count: number): number[][] {
  const result: number[][] = []
  const walk = (start: number, picked: number[]): void => {
    if (picked.length === count) {
      result.push([...picked])
      return
    }
    for (let index = start; index <= rounds.length - (count - picked.length); index++) {
      picked.push(rounds[index]!)
      walk(index + 1, picked)
      picked.pop()
    }
  }
  walk(0, [])
  return result
}

/**
 * 从一组轮次里按确定性优先级挑出互不相邻的若干轮；容量不足时再放宽一格。
 * 使用组合枚举而不是贪心，保证 9 轮里选 4 轮这类容量刚好够的配额也能完全打散。
 */
function pickSpreadRounds(rng: { nextUint32(): number }, rounds: readonly number[], count: number): number[] {
  if (count <= 0) return []
  const sorted = [...rounds].sort((a, b) => a - b)
  const priority = sorted.map((round) => ({ round, key: rng.nextUint32() }))
    .sort((a, b) => a.key - b.key || a.round - b.round)
    .map((item) => item.round)
  return pickSpaced(sorted, count, priority)
}

/** 按 rankOrder 的优先级选组合；非相邻优先，容量不足时只要求不重复。 */
function pickSpaced(rounds: readonly number[], count: number, rankOrder: readonly number[]): number[] {
  if (count <= 0 || rounds.length === 0) return []
  const rank = new Map(rankOrder.map((round, index) => [round, index]))
  const score = (combo: readonly number[]) => combo.reduce((sum, round) => sum + (rank.get(round) ?? 1_000_000), 0)
  const candidates = combinations([...rounds].sort((a, b) => a - b), Math.min(count, rounds.length))
  const spaced = candidates.filter((combo) => combo.every((round, index) => index === 0 || round - combo[index - 1]! >= 2))
  const relaxed = candidates.filter((combo) => combo.every((round, index) => index === 0 || round - combo[index - 1]! >= 1))
  const pool = spaced.length ? spaced : relaxed
  pool.sort((a, b) => score(a) - score(b) || a.join(',').localeCompare(b.join(','), 'en', { numeric: true }))
  return pool[0] ?? []
}

/**
 * 最高风档 1–2 轮：优先夏末与秋季，其次夏中；两轮不得相邻，且只能晴天标准草皮。
 * 用组合枚举保证两轮在容量允许时一定不相邻。
 */
function pickGaleRounds(rng: { nextUint32(): number }, anomalyRounds: readonly number[], count: number): number[] {
  const pools = [
    anomalyRounds.filter((round) => round >= 16 && round <= 29),
    anomalyRounds.filter((round) => round >= 11 && round <= 15),
    [...anomalyRounds],
  ]
  const ranked: number[] = []
  for (const pool of pools) {
    const order = pool.map((round) => ({ round, key: rng.nextUint32() }))
      .sort((a, b) => a.key - b.key || a.round - b.round)
      .map((item) => item.round)
    for (const round of order) if (!ranked.includes(round)) ranked.push(round)
  }
  return pickSpaced(anomalyRounds, count, ranked)
}

type Combo = { weather: WeatherId; surface: SurfaceId }

const PHASE_COMBOS: Record<PhaseId, readonly { combo: Combo; weight: number }[]> = {
  // 春：降雨 + 标准草皮为主，偶尔雨后泥地。
  spring: [
    { combo: { weather: 'rain', surface: 'grass' }, weight: 62 },
    { combo: { weather: 'clear', surface: 'mud' }, weight: 22 },
    { combo: { weather: 'rain', surface: 'mud' }, weight: 16 },
  ],
  // 夏：阵雨、晴天有风，少量沙地/扬沙。
  summer: [
    { combo: { weather: 'rain', surface: 'grass' }, weight: 40 },
    { combo: { weather: 'clear', surface: 'grass' }, weight: 32 },
    { combo: { weather: 'clear', surface: 'sand' }, weight: 18 },
    { combo: { weather: 'sandstorm', surface: 'sand' }, weight: 10 },
  ],
  // 秋：晴天有风为主，少量降雨。
  autumn: [
    { combo: { weather: 'clear', surface: 'grass' }, weight: 64 },
    { combo: { weather: 'rain', surface: 'grass' }, weight: 26 },
    { combo: { weather: 'clear', surface: 'mud' }, weight: 10 },
  ],
  // 冬：降雪或积雪场地，其余轮次是标准草皮。
  winter: [
    { combo: { weather: 'snow', surface: 'grass' }, weight: 55 },
    { combo: { weather: 'clear', surface: 'snow' }, weight: 45 },
  ],
}

const REGULAR_WIND_SPEEDS: readonly number[] = [4, 6, 8]

function pickCombo(rng: { float(): number }, phase: PhaseId): Combo {
  const pool = PHASE_COMBOS[phase]
  const total = pool.reduce((sum, item) => sum + item.weight, 0)
  let roll = rng.float() * total
  for (const item of pool) {
    roll -= item.weight
    if (roll < 0) return item.combo
  }
  return pool[pool.length - 1]!.combo
}

/**
 * 生成一个赛区的 38 轮完整环境排期。S1–S4 不调用；旧存档没有 plan 时按标准环境。
 * 种子只包含世界种子、赛季、赛事、赛区、排期版本，不包含球队或玩家信息。
 */
export function buildLeagueEnvironmentPlan(input: {
  worldSeed: number
  seasonIndex: number
  divisionId: string
}): LeagueEnvironmentPlan | undefined {
  if (!Number.isInteger(input.seasonIndex) || input.seasonIndex < OFFICIAL_ENVIRONMENT_MIN_SEASON) return undefined
  const { worldSeed, seasonIndex, divisionId } = input
  const seed = derivedRng(worldSeed, 'official-environment', 'league', OFFICIAL_ENVIRONMENT_SCHEDULE_VERSION, seasonIndex, divisionId)
  const anomalyRounds: number[] = []
  for (const phase of OFFICIAL_LEAGUE_PHASES) {
    const rounds = Array.from({ length: phase.to - phase.from + 1 }, (_, index) => phase.from + index)
    anomalyRounds.push(...pickSpreadRounds(seed, rounds, phase.anomalies))
  }
  anomalyRounds.sort((a, b) => a - b)
  const galeCount = 1 + seed.int(2)
  const galeRounds = pickGaleRounds(seed, anomalyRounds, Math.min(galeCount, anomalyRounds.length))
  const anomalySet = new Set(anomalyRounds)
  const galeSet = new Set(galeRounds)
  const rounds: MatchEnvironment[] = []
  const withTemp = seasonIndex >= TEMPERATURE_MIN_SEASON
  const tempRng = withTemp
    ? derivedRng(worldSeed, 'official-temperature', 'league', OFFICIAL_ENVIRONMENT_SCHEDULE_VERSION, seasonIndex, divisionId)
    : null
  for (let round = 1; round <= OFFICIAL_LEAGUE_ROUNDS; round++) {
    const phase = leaguePhaseForRound(round).id
    if (!anomalySet.has(round)) {
      const temperature = tempRng ? pickPhaseTemperature(tempRng, phase, 'clear', 'grass') : undefined
      rounds.push(standardOfficialEnvironment(`official-league-standard-${divisionId}-r${round}`, `联赛第 ${round} 轮`, temperature))
      continue
    }
    if (galeSet.has(round)) {
      const temperature = tempRng ? pickPhaseTemperature(tempRng, phase, 'clear', 'grass') : undefined
      rounds.push(officialEnvironment(`official-league-gale-${divisionId}-r${round}`, 'clear', 'grass', COMPASS[seed.int(COMPASS.length)]!, OFFICIAL_GALE_WIND_SPEED, temperature))
      continue
    }
    const combo = pickCombo(seed, phase)
    const windSpeed = REGULAR_WIND_SPEEDS[seed.int(REGULAR_WIND_SPEEDS.length)]!
    const windDir = COMPASS[seed.int(COMPASS.length)]!
    const temperature = tempRng ? pickPhaseTemperature(tempRng, phase, combo.weather, combo.surface) : undefined
    rounds.push(officialEnvironment(`official-league-${phase}-${divisionId}-r${round}`, combo.weather, combo.surface, windDir, windSpeed, temperature))
  }
  return {
    version: 1,
    scheduleVersion: OFFICIAL_ENVIRONMENT_SCHEDULE_VERSION,
    seasonIndex,
    divisionId,
    rounds,
    anomalyRounds,
    galeRounds,
  }
}

export function hasOfficialEnvironmentSchedule(season: Pick<SeasonState, 'index' | 'environmentPlan'> | undefined): boolean {
  return !!season?.environmentPlan && season.environmentPlan.seasonIndex === season.index
}

/**
 * 是否属于 S5 正式赛上下文（联赛 / 俱乐部赛季杯 / 经典国家队杯）。
 * PvE、友谊赛、旧挑战杯虽然也可能带 engine environment，但不写入正式赛战报字段。
 */
export function isOfficialEnvironmentContext(context: { isLeague: boolean; mode?: string; cupId?: string }): boolean {
  if (context.isLeague) return true
  return context.cupId === 'season-event-classic-national' || !!context.cupId?.startsWith('season-')
}

/** 联赛某轮的环境；旧存档/旧赛季没有排期时返回 undefined（走标准环境）。 */
export function leagueRoundEnvironment(
  season: Pick<SeasonState, 'index' | 'environmentPlan'> | undefined,
  round: number,
): MatchEnvironment | undefined {
  if (!season?.environmentPlan || season.environmentPlan.seasonIndex !== season.index) return undefined
  const value = season.environmentPlan.rounds[round - 1]
  return value ? structuredClone(value) : undefined
}

/* ---------- 杯赛档位 ---------- */

export type CupEnvironmentSlot = {
  /** 0 起始的档位序号，对应 cup.dates / cup.rounds 的下标。 */
  index: number
  kickoffAt: number
  /** 双回合淘汰赛的回合；首版所有两回合档位保持标准。 */
  leg?: 1 | 2
  /** 是否决赛（赛事最后一个档位）。 */
  final?: boolean
}

/**
 * 为一个杯赛的所有预定档位生成环境。档位数量与开球时间在签表球队确定前就已知，
 * 因此环境可以先于对阵公布；改期只改 kickoffAt，不重抽。
 * `leagueRoundAt` 把原计划开球时间映射到联赛轮次，用来选择春夏秋冬。
 */
export function buildSeasonCupEnvironments(input: {
  worldSeed: number
  seasonIndex: number
  cupId: string
  slots: readonly CupEnvironmentSlot[]
  leagueRoundAt: (kickoffAt: number) => number
}): MatchEnvironment[] {
  const { worldSeed, seasonIndex, cupId, slots } = input
  const withTemp = seasonIndex >= TEMPERATURE_MIN_SEASON
  const standard = (temperature?: number) => standardOfficialEnvironment('official-cup-standard', '杯赛', temperature)
  if (seasonIndex < OFFICIAL_ENVIRONMENT_MIN_SEASON || slots.length === 0) return slots.map(() => standard())
  const tempRng = withTemp
    ? derivedRng(worldSeed, 'official-temperature', 'season-cup', OFFICIAL_ENVIRONMENT_SCHEDULE_VERSION, seasonIndex, cupId)
    : null
  if (slots.length <= 2) {
    return slots.map((slot) => {
      const temperature = tempRng ? (slot.final || slot.leg !== undefined ? 18 : pickPhaseTemperature(tempRng, leaguePhaseForRound(input.leagueRoundAt(slot.kickoffAt)).id, 'clear', 'grass')) : undefined
      return standard(temperature)
    })
  }
  const seed = derivedRng(worldSeed, 'official-environment', 'season-cup', OFFICIAL_ENVIRONMENT_SCHEDULE_VERSION, seasonIndex, cupId)
  // 双回合淘汰赛首版整体保持标准（两个回合都不排异常）；只让单场档位参与配额。
  const eligible = slots.filter((slot) => !slot.final && slot.leg === undefined)
  const target = Math.min(eligible.length, Math.floor(slots.length / 3))
  const picked = new Set(pickSpreadRounds(seed, eligible.map((slot) => slot.index), target))
  return slots.map((slot) => {
    const phase = leaguePhaseForRound(input.leagueRoundAt(slot.kickoffAt)).id
    if (!picked.has(slot.index)) {
      const temperature = tempRng ? (slot.final || slot.leg !== undefined ? 18 : pickPhaseTemperature(tempRng, phase, 'clear', 'grass')) : undefined
      return standard(temperature)
    }
    const combo = pickCombo(seed, phase)
    const windSpeed = REGULAR_WIND_SPEEDS[seed.int(REGULAR_WIND_SPEEDS.length)]!
    const windDir = COMPASS[seed.int(COMPASS.length)]!
    const temperature = tempRng ? pickPhaseTemperature(tempRng, phase, combo.weather, combo.surface) : undefined
    return officialEnvironment(`official-cup-${cupId}-r${slot.index + 1}`, combo.weather, combo.surface, windDir, windSpeed, temperature)
  })
}

/** 经典国家队杯第 1–7 轮的环境；固定 2 轮异常、决赛标准，与分桌/签表无关。 */
export function buildClassicCupEnvironments(input: {
  worldSeed: number
  seasonIndex: number
  kickoffs: readonly number[]
  leagueRoundAt: (kickoffAt: number) => number
}): MatchEnvironment[] {
  const { worldSeed, seasonIndex, kickoffs } = input
  const withTemp = seasonIndex >= TEMPERATURE_MIN_SEASON
  const standard = (temperature?: number) => standardOfficialEnvironment('official-classic-standard', '经典国家队杯', temperature)
  if (seasonIndex < OFFICIAL_ENVIRONMENT_MIN_SEASON) return kickoffs.map(() => standard())
  const seed = derivedRng(worldSeed, 'official-environment', 'classic-cup', OFFICIAL_ENVIRONMENT_SCHEDULE_VERSION, seasonIndex)
  const tempRng = withTemp
    ? derivedRng(worldSeed, 'official-temperature', 'classic-cup', OFFICIAL_ENVIRONMENT_SCHEDULE_VERSION, seasonIndex)
    : null
  const selectable = kickoffs.map((_, index) => index).filter((index) => index < kickoffs.length - 1)
  const picked = new Set(pickSpreadRounds(seed, selectable, Math.min(2, selectable.length)))
  return kickoffs.map((kickoffAt, index) => {
    const phase = leaguePhaseForRound(input.leagueRoundAt(kickoffAt)).id
    const isFinal = index === kickoffs.length - 1
    if (!picked.has(index)) {
      const temperature = tempRng ? (isFinal ? 18 : pickPhaseTemperature(tempRng, phase, 'clear', 'grass')) : undefined
      return standard(temperature)
    }
    const combo = pickCombo(seed, phase)
    const windSpeed = REGULAR_WIND_SPEEDS[seed.int(REGULAR_WIND_SPEEDS.length)]!
    const windDir = COMPASS[seed.int(COMPASS.length)]!
    const temperature = tempRng ? pickPhaseTemperature(tempRng, phase, combo.weather, combo.surface) : undefined
    return officialEnvironment(`official-classic-r${index + 1}`, combo.weather, combo.surface, windDir, windSpeed, temperature)
  })
}

/**
 * 幂等回填 S6+ 存量世界缺失的气温字段（用于换季发生在气温功能合入之前的存量赛季）：
 * 严格保留原有每轮天气/场地/风向/风速不变，仅按确定性气温流补齐缺失的 `temperature` 与 `subtitle`。
 */
export function backfillWorldTemperatureEnvironments(world: WorldState, worldSeed: number): number {
  if (world.seasonIndex < TEMPERATURE_MIN_SEASON) return 0
  let updated = 0
  const mergeTemperature = (target: MatchEnvironment | undefined, source: MatchEnvironment | undefined): boolean => {
    if (!target || !source || typeof target.temperature === 'number' || typeof source.temperature !== 'number') return false
    target.temperature = source.temperature
    const tempText = formatTemperatureText(source.temperature)
    if (tempText) {
      if (target.weather === source.weather && target.surface === source.surface && target.windSpeed === source.windSpeed) {
        target.subtitle = source.subtitle
      } else if (!target.subtitle.includes('°C')) {
        target.subtitle = `${target.subtitle} · ${tempText}`
      }
    }
    return true
  }

  for (const division of world.divisions) {
    const divisionId = division.divisionId ?? division.tier ?? 'division'
    const existing = division.environmentPlan
    const needsPlan = !existing || existing.seasonIndex !== world.seasonIndex
    if (needsPlan) {
      const rebuilt = buildLeagueEnvironmentPlan({
        worldSeed,
        seasonIndex: world.seasonIndex,
        divisionId,
      })
      if (rebuilt) {
        division.environmentPlan = rebuilt
        updated += rebuilt.rounds.length
      }
      continue
    }
    if (existing.rounds.some((env) => typeof env?.temperature !== 'number')) {
      const rebuilt = buildLeagueEnvironmentPlan({
        worldSeed,
        seasonIndex: world.seasonIndex,
        divisionId,
      })
      if (rebuilt) {
        for (let i = 0; i < existing.rounds.length; i++) {
          if (mergeTemperature(existing.rounds[i], rebuilt.rounds[i])) updated++
        }
      }
    }
  }

  const cupSlotLeg = (cup: { id: string; dates: readonly number[]; groups?: readonly unknown[] }, index: number): 1 | 2 | undefined => {
    if (!cup.groups?.length || cup.id === 'promotion' || cup.id === 'd1-promotion') return undefined
    const groupRounds = 3
    if (index < groupRounds || index >= cup.dates.length - 1) return undefined
    return (index - groupRounds) % 2 === 0 ? 1 : 2
  }

  for (const cup of world.seasonCups?.cups ?? []) {
    if (!cup.environments?.length) continue
    const missingEnv = cup.environments.some((env) => typeof env?.temperature !== 'number')
    const missingRound = cup.rounds.some((r) => r.environment && typeof r.environment.temperature !== 'number')
    if (!missingEnv && !missingRound) continue
    const rebuilt = buildSeasonCupEnvironments({
      worldSeed,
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
    for (let i = 0; i < cup.environments.length; i++) {
      if (mergeTemperature(cup.environments[i], rebuilt[i])) updated++
    }
    for (let i = 0; i < cup.rounds.length; i++) {
      if (mergeTemperature(cup.rounds[i]?.environment, cup.environments[i] ?? rebuilt[i])) updated++
    }
  }

  return updated
}

/** 把开球时间映射到联赛轮次（用于杯赛按联赛季节选环境）。 */
export function leagueRoundAtTime(season: OfficialSeason, at: number): number {
  const rounds = roundsKickedOff(season.startedAt, at, season.clockShift ?? 0)
  return Math.max(1, Math.min(OFFICIAL_LEAGUE_ROUNDS, rounds || 1))
}

/* ---------- 展示 ---------- */

/** 「北风 6m/s」这类来向描述；UI 必须与「球往哪里偏」分开显示。 */
export function officialWindFromText(environment?: MatchEnvironment | null): string {
  if (!environment || environment.windSpeed <= 0.1) return '无风'
  const direction = WIND_DIRECTIONS[environment.windDir]
  return `${direction.label} ${Math.round(environment.windSpeed)}m/s（从${DIRECTION_SIDE[environment.windDir]}侧吹来）`
}

/** 球被风吹向哪一侧；换边不改变这条世界方向。 */
export function officialWindTowardText(environment?: MatchEnvironment | null): string {
  if (!environment || environment.windSpeed <= 0.1) return '球路不受风影响'
  return `球路偏向${WIND_TOWARD[environment.windDir]}侧`
}

export function officialEnvironmentSummary(environment?: MatchEnvironment | null): string {
  if (!environment) return '晴天 · 标准草皮 · 无风'
  const wind = environment.windSpeed > 0.1 ? `${WIND_DIRECTIONS[environment.windDir].label} ${Math.round(environment.windSpeed)}m/s` : '无风'
  const temp = formatTemperatureText(environment.temperature)
  const suffix = temp ? ` · ${temp}` : ''
  if (environment.weather === 'clear' && environment.surface === 'mud') return `雨后泥地 · ${wind}${suffix}`
  const weather = OFFICIAL_WEATHER_LABELS[environment.weather]
  const surface = OFFICIAL_SURFACE_LABELS[environment.surface]
  return `${weather} · ${surface} · ${wind}${suffix}`
}

/** 简短的战术提示，只描述已有物理边界。 */
export function officialEnvironmentHint(environment?: MatchEnvironment | null): string {
  if (!environment) return '标准场：无额外环境修正。'
  const hints: string[] = []
  if (environment.windSpeed > 0.1) hints.push('风影响高传与传中落点')
  if (environment.surface === 'mud' || environment.surface === 'sand') hints.push('地滚球减速更快、起步更吃力')
  if (environment.surface === 'snow') hints.push('地滚球更滑、起步略慢')
  if (environment.weather === 'rain') hints.push('接球可控距离缩短，门将抱球更容易脱手')
  if (environment.weather === 'snow') hints.push('接球可控距离略缩短')
  if (environment.weather === 'sandstorm') hints.push('长高球接应距离略缩短')
  const band = temperatureBandOf(environment.temperature)
  if (band === 'scorching') hints.push('酷暑高温：赛中体力消耗显著加快（+22%），赛后体能损耗增加，极温伤病风险略升')
  else if (band === 'hot') hints.push('炎热天气：赛中体力消耗加快（+12%），赛后体能损耗略增')
  else if (band === 'cold') hints.push('寒冷天气：跑动与起步略慢，停球手感略降')
  else if (band === 'freezing') hints.push('严寒低温：跑动与起步明显受限，停球手感下降，极温伤病风险略升')
  return hints.length ? `${hints.join('；')}。` : '标准场：无额外环境修正。'
}

/** 风的实际世界方向（用于测试/复盘）：不会因为换边或加时而改变。 */
export function officialWindWorldVector(environment?: MatchEnvironment | null): { x: number; y: number } {
  if (!environment || environment.windSpeed <= 0.1) return { x: 0, y: 0 }
  const physics = matchEnvironmentPhysics(environment)
  return { x: physics.windX, y: physics.windY }
}

