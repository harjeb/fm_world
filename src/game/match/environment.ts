/**
 * 巅峰之路 · 无尽之路的比赛环境（风 / 场地 / 天气）与场地适应技能。
 *
 * 设计见 docs/s4-peak-endless-road-design.md §4。要点：
 * 1. 复用 3D 点球的环境枚举（`PitchEnvironment`：来向风、天气、场地），
 *    但换成**球场坐标**：+x 指北、+y 指东（东风吹向西 = (0, -speed)）；
 * 2. 风只作用于空中球，加速度 = 风速 × 0.06 /s，两套引擎用同一套规则；
 * 3. 场地只改变地滚球的减速倍率；天气改变接球可控距离与雨天门将抱球；
 * 4. 场地适应技能（泥泞/沙地/雪地）按金色 30%、彩色 45% 抵消个人起步惩罚；
 * 5. 环境缺省（无风、草皮、晴天）时所有倍率都是 1，旧比赛与旧回放逐位不变。
 */
import type { SkillId, SkillTier } from '../types.ts'
import {
  isFacilityAvailable,
  weatherFacilityHomeMastery,
  weatherFacilitySurfaceMitigation,
  weatherFacilityTemperatureMitigation,
  weatherFacilityWeatherMitigation,
  weatherFacilityWindMitigation,
} from '../economy.ts'
import {
  WIND_DIRECTIONS,
  WEATHER_LABELS,
  SURFACE_LABELS,
  type PitchEnvironment,
  type SurfaceId,
  type WeatherId,
  type WindCompass,
} from '../penalty/environment.ts'

export type { PitchEnvironment, SurfaceId, WeatherId, WindCompass }
export { WEATHER_LABELS, SURFACE_LABELS }

/** 环境规则版本：改动映射或参数时递增，已经开赛的比赛沿用开赛快照。 */
export const MATCH_ENVIRONMENT_VERSION = 1

/** 正式比赛环境启用温度系统的起始赛季（S1–S5 与旧比赛快照不带温度，保持向后兼容）。 */
export const TEMPERATURE_MIN_SEASON = 6

export type TemperatureBand = 'freezing' | 'cold' | 'mild' | 'hot' | 'scorching'

export const TEMPERATURE_LABELS: Record<TemperatureBand, string> = {
  freezing: '严寒',
  cold: '寒冷',
  mild: '舒适',
  hot: '炎热',
  scorching: '酷暑',
}

/**
 * 五档温度划分（°C）：
 * - 严寒：≤ 0°C
 * - 寒冷：1–8°C
 * - 舒适：9–29°C（缺省温度按舒适处理，无任何修正）
 * - 炎热：30–34°C
 * - 酷暑：≥ 35°C
 */
export function temperatureBandOf(temperature?: number | null): TemperatureBand {
  if (typeof temperature !== 'number' || !Number.isFinite(temperature)) return 'mild'
  const t = Math.round(temperature)
  if (t <= 0) return 'freezing'
  if (t <= 8) return 'cold'
  if (t <= 29) return 'mild'
  if (t <= 34) return 'hot'
  return 'scorching'
}

export function hasTemperatureEffect(environment?: MatchEnvironment | null): boolean {
  return !!environment && typeof environment.temperature === 'number' && Number.isFinite(environment.temperature) && temperatureBandOf(environment.temperature) !== 'mild'
}

export function formatTemperatureText(temperature?: number | null): string {
  if (typeof temperature !== 'number' || !Number.isFinite(temperature)) return ''
  const t = Math.round(temperature)
  return `${t}°C ${TEMPERATURE_LABELS[temperatureBandOf(t)]}`
}

export type MatchEnvironment = PitchEnvironment & {
  version: typeof MATCH_ENVIRONMENT_VERSION
  /** S6+ 正式比赛气温（整数 °C）；缺省时按舒适温度处理，保证 S1–S5 与旧回放不变。 */
  temperature?: number
  /** S8 绿茵变异大乱斗专用物理参数覆盖；缺省时常规比赛逐位零变化。 */
  brawlOverrides?: Partial<MatchEnvironmentPhysics>
}

/** 无风 · 晴 · 草皮。缺省环境，所有倍率为 1。 */
export const STANDARD_MATCH_ENVIRONMENT: MatchEnvironment = {
  version: MATCH_ENVIRONMENT_VERSION,
  id: 'match-standard',
  label: '标准晴夜',
  subtitle: '无风 · 晴朗夜场 · 标准草皮',
  windDir: 'S',
  windSpeed: 0,
  weather: 'clear',
  surface: 'grass',
}

/* ---------- 关卡 → 环境 ---------- */

const COMPASS: readonly WindCompass[] = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']

/** 稳定的关卡散列，保证同一关永远同样的风向。 */
function stageHash(stage: number, salt: number): number {
  let value = (stage * 2654435761 + salt * 40503) >>> 0
  value ^= value >>> 15
  value = Math.imul(value, 2246822519) >>> 0
  value ^= value >>> 13
  return value >>> 0
}

function env(
  stage: number,
  surface: SurfaceId,
  weather: WeatherId,
  windSpeed: number,
): MatchEnvironment {
  const windDir = windSpeed > 0 ? COMPASS[stageHash(stage, 7) % COMPASS.length] : 'S'
  return {
    version: MATCH_ENVIRONMENT_VERSION,
    id: `peak-${stage}`,
    label: `${WEATHER_LABELS[weather]} · ${SURFACE_LABELS[surface]}`,
    subtitle:
      surface === 'grass' && weather === 'clear'
        ? `标准草皮 · ${windSpeed > 0 ? `${WIND_DIRECTIONS[windDir].label} ${windSpeed}m/s` : '无风'}`
        : `${SURFACE_LABELS[surface]} · ${WEATHER_LABELS[weather]} · ${windSpeed > 0 ? `${WIND_DIRECTIONS[windDir].label} ${windSpeed}m/s` : '无风'}`,
    windDir,
    windSpeed,
    weather,
    surface,
  }
}

/**
 * 无尽关卡的比赛环境。按设计文档的开放节奏：
 * - 101–149：标准草皮、晴天、无风；
 * - 150：标准草皮，第一次体验 4 m/s 的风；
 * - 151–199：沙地/积雪/草皮穿插，部分关卡 8 m/s；天气效果从 201 关开始；
 * - 200：泥地，先体验泥地本身；
 * - 201–220：泥地，晴天与降雨轮换（201 关雨战）；
 * - 221 起：按章节轮换场地与天气，常用 4–8 m/s，每十关有一场 11 m/s 的进阶风。
 */
export function peakStageEnvironment(stage: number): MatchEnvironment {
  const value = Math.max(1, Math.round(stage))
  if (value <= 149) return { ...STANDARD_MATCH_ENVIRONMENT, id: `peak-${value}` }
  if (value === 150) return env(value, 'grass', 'clear', 4)
  if (value < 200) {
    const surfaces: readonly SurfaceId[] = ['grass', 'sand', 'snow', 'sand', 'grass']
    const surface = surfaces[stageHash(value, 3) % surfaces.length]
    const wind = stageHash(value, 11) % 5 === 0 ? 8 : 4
    return env(value, surface, 'clear', wind)
  }
  if (value === 200) return env(value, 'mud', 'clear', 4)
  if (value <= 220) {
    // 201 关用雨天演示湿球处理，之后晴天与降雨轮换。
    const weather: WeatherId = (value - 201) % 2 === 0 ? 'rain' : 'clear'
    // 首场雨战（201 关）用 4 m/s，之后每四关出现一场 8 m/s。
    const wind = value > 201 && (value - 201) % 4 === 0 ? 8 : 4
    return env(value, 'mud', weather, wind)
  }
  // 221 起按章节轮换；场地与天气各自循环，允许晴天回访。
  const surfaces: readonly SurfaceId[] = ['mud', 'sand', 'snow', 'grass']
  const weathers: readonly WeatherId[] = ['clear', 'rain', 'clear', 'snow', 'sandstorm']
  const chapter = Math.floor((value - 221) / 10)
  const surface = surfaces[chapter % surfaces.length]
  const weather = weathers[(chapter + Math.floor((value - 221) % 10 / 3)) % weathers.length]
  const wind = (value - 221) % 10 === 9 ? 11 : stageHash(value, 5) % 3 === 0 ? 8 : 4
  return env(value, surface, weather, wind)
}

/* ---------- 物理换算 ---------- */

/** 风对空中球的加速度系数（1/s）。8 m/s 正侧风作用 1.5 秒侧移约 0.54 m。 */
export const WIND_ACCEL_PER_MPS = 0.06

export type MatchEnvironmentPhysics = {
  /** 球场坐标下的风速向量（m/s）：+x 指北、+y 指东。 */
  windX: number
  windY: number
  /** 空中球每秒获得的额外速度 = 风速 × 该系数。 */
  windAccel: number
  /** 地滚球减速倍率（>1 更快停下）。 */
  groundDecelScale: number
  /** 外场球员接球可控距离倍率（合并天气湿滑与低温僵硬）。 */
  receptionScale: number
  /** 门将抱球概率修正（负值更容易脱手）。 */
  keeperCatchDelta: number
  /** 球员起步/转向的基础倍率（<1 更吃力，场地适应技能可再抵消）。 */
  playerStartScale: number
  /** 是否使用高可视比赛用球。 */
  hiVisBall: boolean
  /** 沙尘只影响长高球的接应。 */
  longBallReceptionScale: number
  /** 当前气温档位（无温度字段时恒为 mild）。 */
  temperatureBand: TemperatureBand
  /** 高温带来的赛中体力消耗倍率（炎热 1.12 / 酷暑 1.22，其余 1）。 */
  staminaDrainScale: number
  /** 高温带来的赛后持久体能损耗倍率（炎热 1.08 / 酷暑 1.16，其余 1）。 */
  conditionLossScale: number
  /** 低温带来的跑动极速倍率（寒冷 0.97 / 严寒 0.94，其余 1）。 */
  paceScale: number
  /** 低温带来的启动加速倍率（寒冷 0.96 / 严寒 0.92，其余 1）。 */
  accelScale: number
  /** 极端温度（严寒 / 酷暑）带来的伤病风险倍率（1.15，其余 1）。 */
  injuryScale: number
}

/** 气象来向 → 球场坐标的推动方向：+x 指北、+y 指东。 */
const WIND_VECTOR: Record<WindCompass, { x: number; y: number }> = {
  N: { x: -1, y: 0 },
  NE: { x: -Math.SQRT1_2, y: -Math.SQRT1_2 },
  E: { x: 0, y: -1 },
  SE: { x: -Math.SQRT1_2, y: Math.SQRT1_2 },
  S: { x: 1, y: 0 },
  SW: { x: Math.SQRT1_2, y: -Math.SQRT1_2 },
  W: { x: 0, y: 1 },
  NW: { x: Math.SQRT1_2, y: Math.SQRT1_2 },
}

const NEUTRAL_PHYSICS: MatchEnvironmentPhysics = {
  windX: 0,
  windY: 0,
  windAccel: 0,
  groundDecelScale: 1,
  receptionScale: 1,
  keeperCatchDelta: 0,
  playerStartScale: 1,
  hiVisBall: false,
  longBallReceptionScale: 1,
  temperatureBand: 'mild',
  staminaDrainScale: 1,
  conditionLossScale: 1,
  paceScale: 1,
  accelScale: 1,
  injuryScale: 1,
}

export function isStandardMatchEnvironment(environment?: MatchEnvironment | null): boolean {
  return !environment
    || (environment.windSpeed <= 0.1
      && environment.weather === 'clear'
      && environment.surface === 'grass'
      && !hasTemperatureEffect(environment)
      && !environment.brawlOverrides)
}

/** 环境 → 全场物理参数。无风草皮晴天且温度舒适返回全 1，保证旧比赛逐位不变。 */
export function matchEnvironmentPhysics(environment?: MatchEnvironment | null): MatchEnvironmentPhysics {
  if (isStandardMatchEnvironment(environment)) return { ...NEUTRAL_PHYSICS }
  const env = environment!
  const vector = WIND_VECTOR[env.windDir]
  const allowHighWind = Boolean(env.brawlOverrides && env.windSpeed > 24)
  const speed = Math.max(0, allowHighWind ? Math.min(40, env.windSpeed) : Math.min(24, env.windSpeed))
  const temperatureBand = temperatureBandOf(env.temperature)
  const weatherReception = env.weather === 'rain' ? 0.95 : env.weather === 'snow' ? 0.97 : 1
  const tempReception = temperatureBand === 'freezing' ? 0.96 : temperatureBand === 'cold' ? 0.98 : 1
  const base: MatchEnvironmentPhysics = {
    windX: speed > 0.1 ? vector.x * speed : 0,
    windY: speed > 0.1 ? vector.y * speed : 0,
    windAccel: speed > 0.1 ? WIND_ACCEL_PER_MPS : 0,
    groundDecelScale:
      env.surface === 'mud'
        ? 1.15
        : env.surface === 'sand'
          ? 1.2
          : env.surface === 'snow'
            ? 0.9
            : 1,
    receptionScale: Math.round(weatherReception * tempReception * 10_000) / 10_000,
    keeperCatchDelta: env.weather === 'rain' ? -0.04 : 0,
    playerStartScale:
      env.surface === 'mud' ? 0.9 : env.surface === 'sand' ? 0.93 : env.surface === 'snow' ? 0.95 : 1,
    hiVisBall: env.surface === 'snow' || env.weather === 'snow',
    longBallReceptionScale: env.weather === 'sandstorm' ? 0.96 : 1,
    temperatureBand,
    staminaDrainScale: temperatureBand === 'scorching' ? 1.22 : temperatureBand === 'hot' ? 1.12 : 1,
    conditionLossScale: temperatureBand === 'scorching' ? 1.16 : temperatureBand === 'hot' ? 1.08 : 1,
    paceScale: temperatureBand === 'freezing' ? 0.94 : temperatureBand === 'cold' ? 0.97 : 1,
    accelScale: temperatureBand === 'freezing' ? 0.92 : temperatureBand === 'cold' ? 0.96 : 1,
    injuryScale: temperatureBand === 'freezing' || temperatureBand === 'scorching' ? 1.15 : 1,
  }
  return env.brawlOverrides ? { ...base, ...env.brawlOverrides } : base
}

/**
 * 抽象引擎（主队始终攻向 +x）在当前时段的实际风向量：
 * 下半场与加时上半场把世界风向反向两轴，加时下半场再翻回；同一时段两队共用一个向量。
 * 换边只改变进攻方向，不改变球场坐标系里的实际风向。
 */
export function matchEnvironmentWindForHalf(
  environment: MatchEnvironment | null | undefined,
  half: 1 | 2,
  extraTimeHalf?: 1 | 2,
): { x: number; y: number } {
  const physics = matchEnvironmentPhysics(environment)
  if (physics.windAccel <= 0) return { x: 0, y: 0 }
  const swapped = half === 2 && extraTimeHalf !== 2
  const sign = swapped ? -1 : 1
  // `|| 0` 避免出现 -0：存档与断言里 0 和 -0 不相等。
  return { x: physics.windX * sign || 0, y: physics.windY * sign || 0 }
}

/* ---------- 场地适应技能 ---------- */

export const MUD_ADAPT_SKILL = 'sh_aux_mud_adapt' as const
export const SAND_ADAPT_SKILL = 'sh_aux_sand_adapt' as const
export const SNOW_ADAPT_SKILL = 'sh_aux_snow_adapt' as const

export type AdaptationSkillId = typeof MUD_ADAPT_SKILL | typeof SAND_ADAPT_SKILL | typeof SNOW_ADAPT_SKILL

const SURFACE_ADAPT: Record<SurfaceId, AdaptationSkillId | undefined> = {
  mud: MUD_ADAPT_SKILL,
  sand: SAND_ADAPT_SKILL,
  snow: SNOW_ADAPT_SKILL,
  grass: undefined,
}

/** 该场地对应的适应技能；草皮没有。 */
export function adaptationSkillForSurface(surface: SurfaceId): AdaptationSkillId | undefined {
  return SURFACE_ADAPT[surface]
}

/** 场地适应减免比例：金色 30%，彩色 45%，没有技能为 0。 */
export function adaptationMitigation(
  skills: readonly SkillId[] | undefined,
  tiers: Partial<Record<SkillId, SkillTier>> | undefined,
  surface: SurfaceId,
): number {
  const id = SURFACE_ADAPT[surface]
  if (!id || !skills?.includes(id)) return 0
  return tiers?.[id] === 'rainbow' ? 0.45 : 0.3
}

export type AdaptationHolder = {
  skills?: readonly SkillId[]
  skillTiers?: Partial<Record<SkillId, SkillTier>>
}

/** 单个球员在该环境下的起步/转向倍率：先吃场地惩罚，再由适应技能、全天候基地与主场适应加深乘法叠加抵消。 */
export function playerEnvironmentStartScale(
  baseScale: number,
  surface: SurfaceId,
  holder?: AdaptationHolder | null,
  weatherStage?: number,
  isHome = false,
): number {
  if (baseScale >= 1) return 1
  const skillMitigation = adaptationMitigation(holder?.skills, holder?.skillTiers, surface)
  const facilityMitigation = weatherFacilitySurfaceMitigation(weatherStage)
  const homeMastery = isHome ? weatherFacilityHomeMastery(weatherStage) : 0
  return 1 - (1 - baseScale) * (1 - skillMitigation) * (1 - facilityMitigation) * (1 - homeMastery)
}

/** 恶劣天气接球/沙尘高球接应倍率：经全天候训练基地（LV2+）与主场适应加深（LV4+）减免后的实际倍率。 */
export function effectiveWeatherReceptionScale(baseScale: number, weatherStage?: number, isHome = false): number {
  if (baseScale >= 1) return 1
  const mitigation = weatherFacilityWeatherMitigation(weatherStage)
  const homeMastery = isHome ? weatherFacilityHomeMastery(weatherStage) : 0
  if (mitigation <= 0 && homeMastery <= 0) return baseScale
  return 1 - (1 - baseScale) * (1 - mitigation) * (1 - homeMastery)
}

/** 雨天门将抱球修正（负值）：经全天候训练基地（LV2+）与主场适应加深（LV4+）减免后的实际修正。 */
export function effectiveWeatherKeeperCatchDelta(baseDelta: number, weatherStage?: number, isHome = false): number {
  if (baseDelta >= 0) return baseDelta
  const mitigation = weatherFacilityWeatherMitigation(weatherStage)
  const homeMastery = isHome ? weatherFacilityHomeMastery(weatherStage) : 0
  if (mitigation <= 0 && homeMastery <= 0) return baseDelta
  return baseDelta * (1 - mitigation) * (1 - homeMastery)
}

/** 强风高空球影响系数：经全天候训练基地（LV3+）与主场适应加深（LV4+）减免后的实际风力倍率（1 = 无减免）。 */
export function effectiveWeatherWindScale(weatherStage?: number, isHome = false): number {
  const mitigation = weatherFacilityWindMitigation(weatherStage)
  const homeMastery = isHome ? weatherFacilityHomeMastery(weatherStage) : 0
  if (mitigation <= 0 && homeMastery <= 0) return 1
  return (1 - mitigation) * (1 - homeMastery)
}

function temperatureMitigationFactor(weatherStage?: number, isHome = false): number {
  const mitigation = weatherFacilityTemperatureMitigation(weatherStage)
  const homeMastery = isHome ? weatherFacilityHomeMastery(weatherStage) : 0
  return (1 - mitigation) * (1 - homeMastery)
}

/** 高温赛中体力消耗倍率：经全天候训练基地（LV2+）与主场适应加深（LV4+）减免后的实际倍率（≥ 1）。 */
export function effectiveTemperatureStaminaScale(baseScale: number, weatherStage?: number, isHome = false): number {
  if (baseScale <= 1) return 1
  return 1 + (baseScale - 1) * temperatureMitigationFactor(weatherStage, isHome)
}

/** 高温赛后持久体能损耗倍率：经全天候训练基地与主场适应减免后的实际倍率（≥ 1）。 */
export function effectiveTemperatureConditionScale(baseScale: number, weatherStage?: number, isHome = false): number {
  if (baseScale <= 1) return 1
  return 1 + (baseScale - 1) * temperatureMitigationFactor(weatherStage, isHome)
}

/** 低温跑动/加速倍率：经全天候训练基地与主场适应减免后的实际倍率（≤ 1）。 */
export function effectiveTemperatureMoveScale(baseScale: number, weatherStage?: number, isHome = false): number {
  if (baseScale >= 1) return 1
  return 1 - (1 - baseScale) * temperatureMitigationFactor(weatherStage, isHome)
}

/** 极端温度伤病风险倍率：经全天候训练基地与主场适应减免后的实际倍率（≥ 1）。 */
export function effectiveTemperatureInjuryScale(baseScale: number, weatherStage?: number, isHome = false): number {
  if (baseScale <= 1) return 1
  return 1 + (baseScale - 1) * temperatureMitigationFactor(weatherStage, isHome)
}

function buildEnvironmentSubtitle(
  surface: SurfaceId,
  weather: WeatherId,
  windDir: WindCompass,
  windSpeed: number,
  windBuffered = false,
  temperature?: number,
): string {
  const windText = windSpeed > 0.1 ? `${WIND_DIRECTIONS[windDir].label} ${Math.round(windSpeed * 10) / 10}m/s` : '无风'
  const tempText = formatTemperatureText(temperature)
  const base = surface === 'grass' && weather === 'clear'
    ? `标准草皮 · ${windText}`
    : `${SURFACE_LABELS[surface]} · ${WEATHER_LABELS[weather]} · ${windText}`
  const withTemp = tempText ? `${base} · ${tempText}` : base
  return windBuffered ? `${withTemp} · 挡风缓和` : withTemp
}

/**
 * 主场看台挡风改造（LV4+）：
 * - 完整保留全部天气（雨/雪/沙尘）、温度与场地（泥/沙/雪地），绝不抹除气象玩法与场地适应价值；
 * - 仅在出现 >8 m/s 极端强风时通过看台结构缓和风速：LV4 降 20%、LV5 1–4 阶降 30%、满级（25 阶）降 35%（如 11→7.2 m/s）；
 * - 主队在自己主场还额外享有非对称的「主场适应加深」（见 weatherFacilityHomeMastery），客队不享受。
 */
export function homeWeatherProtection(
  environment: MatchEnvironment,
  homeWeatherStage?: number,
): MatchEnvironment {
  if (typeof homeWeatherStage !== 'number' || !Number.isFinite(homeWeatherStage) || homeWeatherStage < 16) {
    return environment
  }
  if (!(environment.windSpeed > 8)) return environment
  const stage = Math.floor(homeWeatherStage)
  const factor = stage >= 25 ? 0.65 : stage >= 21 ? 0.70 : 0.80
  const windSpeed = Math.round(environment.windSpeed * factor * 10) / 10
  if (windSpeed === environment.windSpeed) return environment

  return {
    ...environment,
    windSpeed,
    subtitle: buildEnvironmentSubtitle(environment.surface, environment.weather, environment.windDir, windSpeed, true, environment.temperature),
  }
}

/** 稳定的字符串哈希，用于 S5+ 联赛/杯赛确定性气象生成（不消费比赛 RNG）。 */
function stringHash32(input: string, seed: number): number {
  let h = (2166136261 ^ (seed >>> 0)) >>> 0
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  h ^= h >>> 16
  h = Math.imul(h, 2246822519) >>> 0
  h ^= h >>> 13
  return h >>> 0
}

/** S6+ 按轮次阶段与天气/场地确定性生成合理气温（°C）。 */
function pickSeasonFallbackTemperature(round: number, weather: WeatherId, surface: SurfaceId, h: number): number {
  const span = (min: number, max: number) => min + (h % (max - min + 1))
  if (weather === 'snow' || surface === 'snow') return span(-6, 0)
  if (weather === 'sandstorm') return span(31, 37)
  if (round <= 10) return weather === 'rain' ? span(12, 18) : surface === 'sand' ? span(26, 33) : span(14, 26)
  if (round <= 20) return weather === 'rain' ? span(19, 25) : span(25, 36)
  if (round <= 30) return weather === 'rain' ? span(2, 8) : span(-3, 9)
  return weather === 'rain' ? span(10, 17) : span(14, 25)
}

/**
 * 正式赛季（联赛/赛季杯）比赛日环境：
 * - S1–S4（seasonIndex < 5）：返回 undefined，保持原有标准晴夜草皮与旧赛季逐位一致；
 * - S5 起（seasonIndex >= 5）：按赛季号、轮次与对阵确定性生成四季天气/场地/风力，并叠加主队全天候训练基地防护；
 * - S6 起（seasonIndex >= 6）：额外附带气温（°C），不影响 S5 既有行为。
 */
export function seasonMatchEnvironment(
  seed: number,
  seasonIndex: number,
  round: number,
  matchKey: string,
  homeWeatherStage?: number,
): MatchEnvironment | undefined {
  if (!Number.isFinite(seasonIndex) || !isFacilityAvailable('weather', seasonIndex)) return undefined
  const h1 = stringHash32(`${seasonIndex}:${round}:${matchKey}:env`, seed)
  const h2 = stringHash32(`${seasonIndex}:${round}:${matchKey}:wind`, seed ^ 0x9e3779b9)
  const roll = h1 % 100
  const r = Math.max(1, Math.round(round))

  let surface: SurfaceId = 'grass'
  let weather: WeatherId = 'clear'
  let windSpeed = 0

  if (r <= 10) {
    // 季初（夏末初秋）：多晴朗微风，偶见阵雨、沙地与沙尘
    if (roll < 60) {
      windSpeed = h2 % 3 === 0 ? 4 : 0
    } else if (roll < 75) {
      weather = 'rain'
      windSpeed = h2 % 2 === 0 ? 4 : 8
    } else if (roll < 85) {
      surface = 'mud'
      weather = 'rain'
      windSpeed = h2 % 2 === 0 ? 4 : 8
    } else if (roll < 95) {
      surface = 'sand'
      windSpeed = h2 % 2 === 0 ? 4 : 8
    } else {
      surface = 'sand'
      weather = 'sandstorm'
      windSpeed = h2 % 3 === 0 ? 11 : 8
    }
  } else if (r <= 20) {
    // 季中（深秋雨季）：降雨、泥泞与大风增多
    if (roll < 45) {
      windSpeed = h2 % 2 === 0 ? 4 : 0
    } else if (roll < 70) {
      surface = 'mud'
      weather = 'rain'
      windSpeed = h2 % 3 === 0 ? 8 : 4
    } else if (roll < 85) {
      weather = 'rain'
      windSpeed = 8
    } else if (roll < 95) {
      windSpeed = h2 % 2 === 0 ? 11 : 8
    } else {
      surface = 'sand'
      weather = 'sandstorm'
      windSpeed = 8
    }
  } else if (r <= 30) {
    // 冬季赛程：降雪、积雪球场、冷雨泥泞与强风
    if (roll < 40) {
      windSpeed = h2 % 2 === 0 ? 4 : 0
    } else if (roll < 65) {
      surface = 'snow'
      weather = 'snow'
      windSpeed = h2 % 2 === 0 ? 8 : 4
    } else if (roll < 80) {
      surface = 'mud'
      weather = 'rain'
      windSpeed = 8
    } else if (roll < 90) {
      surface = 'snow'
      windSpeed = h2 % 2 === 0 ? 8 : 4
    } else {
      windSpeed = h2 % 2 === 0 ? 11 : 8
    }
  } else {
    // 季末冲刺（春季）：以标准草皮为主，穿插春雨泥泞、强风与风沙
    if (roll < 55) {
      windSpeed = h2 % 3 === 0 ? 4 : 0
    } else if (roll < 75) {
      surface = 'mud'
      weather = 'rain'
      windSpeed = h2 % 2 === 0 ? 8 : 4
    } else if (roll < 85) {
      surface = 'sand'
      windSpeed = h2 % 2 === 0 ? 8 : 4
    } else if (roll < 95) {
      windSpeed = h2 % 2 === 0 ? 11 : 8
    } else {
      surface = 'sand'
      weather = 'sandstorm'
      windSpeed = h2 % 2 === 0 ? 11 : 8
    }
  }

  const windDir: WindCompass = windSpeed > 0 ? COMPASS[(h2 >>> 4) % COMPASS.length] : 'S'
  const temperature = seasonIndex >= TEMPERATURE_MIN_SEASON
    ? pickSeasonFallbackTemperature(r, weather, surface, stringHash32(`${seasonIndex}:${round}:${matchKey}:temp`, seed ^ 0x85ebca6b))
    : undefined
  const raw: MatchEnvironment = {
    version: MATCH_ENVIRONMENT_VERSION,
    id: `s${seasonIndex}-r${r}-${(h1 >>> 0).toString(36)}`,
    label: `${WEATHER_LABELS[weather]} · ${SURFACE_LABELS[surface]}`,
    subtitle: buildEnvironmentSubtitle(surface, weather, windDir, windSpeed, false, temperature),
    windDir,
    windSpeed,
    weather,
    surface,
    ...(temperature !== undefined ? { temperature } : {}),
  }
  return homeWeatherProtection(raw, homeWeatherStage)
}

/** 展示用：环境的一句话摘要。 */
export function matchEnvironmentSummary(environment?: MatchEnvironment | null): string {
  if (!environment) return '标准晴夜 · 标准草皮 · 无风'
  const dir = WIND_DIRECTIONS[environment.windDir]
  const wind = environment.windSpeed > 0.1 ? `${dir.label} ${Math.round(environment.windSpeed * 10) / 10}m/s` : '无风'
  const tempText = formatTemperatureText(environment.temperature)
  const bufferedTag = environment.subtitle?.includes('挡风缓和') ? ' · 挡风缓和' : ''
  return `${WEATHER_LABELS[environment.weather]} · ${SURFACE_LABELS[environment.surface]} · ${wind}${tempText ? ` · ${tempText}` : ''}${bufferedTag}`
}
