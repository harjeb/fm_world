/**
 * S8 赛季活动：绿茵变异大乱斗（Mutation Brawl）
 *
 * 设计见 docs/s8-mutation-brawl-design.md。
 * - 每赛季 3 期正式乱斗，每期 8 队 × 4 轮不重复积分闯关（第 1–3 轮单词条，第 4 轮双词条正交叠加）。
 * - 开局 3 选 1 荒诞流派队（同 CA 基底 18 人 = 11 首发 + 7 替补）；第 1–3 轮赛后先亮下轮词条再 3 选 1 挑变异奇兵。
 * - 10 大双边对称变异词条直接驱动 MatchEnvironment / PitchSpec / PesRules / 双倍绝杀计分。
 * - 完全隔离主俱乐部资产与体能；仅按赛季最高档补差发放金币、商店点数、贴花、称号与彩书二选一。
 */
import { caOf } from '../ca.ts'
import { unlockClubTitle, unlockKitDecal } from '../club-cosmetics.ts'
import { createRandomPlayer } from '../data/random-players.ts'
import { economyOf } from '../economy.ts'
import { addLegendBook, ensureLegendBooks, hasLegendBook } from '../legend-books.ts'
import {
  MATCH_ENVIRONMENT_VERSION,
  STANDARD_MATCH_ENVIRONMENT,
  type MatchEnvironment,
} from '../match/environment.ts'
import { createMatchRecord, teamInputFromLineup } from '../match/setup.ts'
import type { MatchState } from '../match/types.ts'
import { PesEngine } from '../pes/engine.ts'
import { GAME_FATIGUE_PER_METER, GAME_RULES, makeBrawlPitch, type PesRules, type PitchSpec } from '../pes/spec.ts'
import { STYLES, type StyleId } from '../pes/tactics.ts'
import { PCG32, splitSeed } from '../rng.ts'
import { isMainAttr } from '../scale.ts'
import { ensureShop } from '../shop.ts'
import { autoFillLineup, repairLineup } from '../squad.ts'
import type {
  AttrKey,
  DetailedPosition,
  ElevenFormationId,
  GameState,
  Lineup,
  MatchBrawlMeta,
  MatchRecord,
  Player,
  Position,
  SkillBookId,
  SkillId,
} from '../types.ts'

export const MUTATION_BRAWL_MIN_SEASON = 8
export const MUTATION_BRAWL_PERIODS = 3
export const MUTATION_BRAWL_ROUNDS = 4
export const BRAWL_SQUAD_SIZE = 18
export const BRAWL_MATCH_DURATION = 600
export const BRAWL_LIVE_CUP_ID = 'brawl-live'
export const BRAWL_REWARD_BOOKS: readonly SkillBookId[] = ['lg_super_long_shot', 'lg_bicycle']
export const BRAWL_DUPLICATE_BOOKS_SHOP_POINTS = 300
export const BRAWL_DECAL_ARC = 'kd_brawl_arc'
export const BRAWL_TITLE_CHAOS_LORD = 'event_brawl_chaos_lord'

export type MutationModifierGroup = 'physical' | 'rules'

export type MutationModifierId =
  | 'typhoon'
  | 'ice_rink'
  | 'butterfingers_rain'
  | 'furnace_heat'
  | 'giant_goal'
  | 'cage_pitch'
  | 'no_offside'
  | 'infinite_stamina'
  | 'long_shot_night'
  | 'double_clutch'

export type BrawlArchetypeId =
  | 'sky_fortress'
  | 'artillery'
  | 'lightning'
  | 'iron_press'
  | 'tiki_scalpel'

export type BrawlGrade = 'D' | 'C' | 'B' | 'A' | 'S'

export type BrawlPeriodPhase =
  | 'pick_archetype'
  | 'pick_ringer'
  | 'prep'
  | 'live'
  | 'finished'

export interface BrawlModifierDef {
  id: MutationModifierId
  name: string
  group: MutationModifierGroup
  badge: string
  summary: string
  tacticalTip: string
  bountyLabel: string
  recommendedFormation: ElevenFormationId
  recommendedStyle: StyleId
}

export interface BrawlArchetypeDef {
  id: BrawlArchetypeId
  name: string
  shortTag: string
  summary: string
  strengthText: string
  weaknessText: string
  formationId: ElevenFormationId
  styleId: StyleId
  color: string
  boostAttrs: Partial<Record<AttrKey, number>>
  nerfAttrs: Partial<Record<AttrKey, number>>
  bonusHeight?: number
  signatureSkills: readonly SkillId[]
}

export interface BrawlRingerTemplate {
  id: string
  codename: string
  position: Position
  detailedPosition: DetailedPosition
  height: number
  tagline: string
  boostAttrs: Partial<Record<AttrKey, number>>
  rainbowSkill: SkillId
  synergyModifiers: readonly MutationModifierId[]
}

export interface BrawlGradeRewardDef {
  grade: BrawlGrade
  minScore: number
  gold: number
  shopPoints: number
  label: string
}

export interface BrawlStandingRow {
  teamId: string
  name: string
  archetype: BrawlArchetypeId
  isPlayer: boolean
  pts: number
  gf: number
  ga: number
  w: number
  d: number
  l: number
}

export interface BrawlRoundPoints {
  result: number
  goals: number
  bounty: number
  total: number
}

export interface BrawlRoundRecord {
  round: number
  modifiers: MutationModifierId[]
  opponentId: string
  opponentName: string
  opponentArchetype: BrawlArchetypeId
  score: { home: number; away: number }
  rawScore: { home: number; away: number }
  doubleClutchGoals: { home: number; away: number }
  pointsEarned: BrawlRoundPoints
  bountyAchieved: string[]
  record?: MatchRecord
}

export interface BrawlArchetypeOption {
  id: BrawlArchetypeId
  name: string
  shortTag: string
  summary: string
  strengthText: string
  weaknessText: string
  formationId: ElevenFormationId
  styleId: StyleId
  color: string
  previewPlayers: Array<{ id: string; name: string; position: DetailedPosition; ca: number; height: number; skills: SkillId[] }>
}

export interface BrawlRingerOption {
  templateId: string
  codename: string
  tagline: string
  synergyModifiers: MutationModifierId[]
  player: Player
}

export interface BrawlAiTeamState {
  id: string
  name: string
  archetype: BrawlArchetypeId
  color: string
  players: Player[]
  lineup: Lineup
}

export interface MutationBrawlPeriod {
  periodIndex: 1 | 2 | 3
  seed: number
  phase: BrawlPeriodPhase
  round: 1 | 2 | 3 | 4
  /** 全 4 轮隐藏词条表（仅服务端/单机内部使用，对外视图按已揭示轮次裁剪）。 */
  scheduleModifiers: Record<number, MutationModifierId[]>
  /** 本期玩家 4 轮对阵的对手 ID（1-indexed: 1..4）。 */
  opponentSchedule: Record<number, string>
  archetypeChoices: BrawlArchetypeOption[]
  chosenArchetype?: BrawlArchetypeId
  squad: Player[]
  lineup?: Lineup
  aiTeams: BrawlAiTeamState[]
  ringerChoices?: BrawlRingerOption[]
  pickedRingerTemplateIds: string[]
  standings: BrawlStandingRow[]
  roundHistory: BrawlRoundRecord[]
  totalScore: number
  grade?: BrawlGrade
  abandoned?: boolean
  completedAt?: number
}

export interface BrawlPeriodSummary {
  periodIndex: 1 | 2 | 3
  archetype?: BrawlArchetypeId
  totalScore: number
  grade?: BrawlGrade
  rank: number
  abandoned?: boolean
  completedAt: number
}

export interface MutationBrawlState {
  seasonIndex: number
  periodsStarted: number
  periodsCompleted: number
  bestGrade?: BrawlGrade
  bestScore: number
  bOrHigherCount: number
  paidGold: number
  paidShopPoints: number
  decalUnlocked?: boolean
  titleUnlocked?: boolean
  bookUnlocked?: boolean
  bookClaimed?: boolean
  bookChosen?: SkillBookId
  shopFallbackClaimed?: boolean
  activePeriod?: MutationBrawlPeriod
  periodSummaries: BrawlPeriodSummary[]
}

export const BRAWL_GRADE_ORDER: readonly BrawlGrade[] = ['D', 'C', 'B', 'A', 'S']

export const BRAWL_GRADE_REWARDS: Readonly<Record<BrawlGrade, BrawlGradeRewardDef>> = {
  D: { grade: 'D', minScore: 0, gold: 200_000, shopPoints: 50, label: 'D 完赛' },
  C: { grade: 'C', minScore: 45, gold: 450_000, shopPoints: 100, label: 'C 入门' },
  B: { grade: 'B', minScore: 80, gold: 700_000, shopPoints: 150, label: 'B 优秀' },
  A: { grade: 'A', minScore: 115, gold: 900_000, shopPoints: 150, label: 'A 大师' },
  S: { grade: 'S', minScore: 145, gold: 1_200_000, shopPoints: 150, label: 'S 巅峰' },
}

export const BRAWL_MODIFIERS: Readonly<Record<MutationModifierId, BrawlModifierDef>> = {
  typhoon: {
    id: 'typhoon',
    name: '台风登陆',
    group: 'physical',
    badge: '32 m/s 狂风',
    summary: '32 m/s 纵风横扫球场，高球大幅漂移、顺风远射如导弹，下半场换边立刻逆转！',
    tacticalTip: '顺风半场多起脚远射与直塞，逆风半场切短传地面渗透。',
    bountyLabel: '禁区外远射破门或单场打进 ≥ 3 球',
    recommendedFormation: '4-2-3-1',
    recommendedStyle: 'directCounter',
  },
  ice_rink: {
    id: 'ice_rink',
    name: '零下冰面',
    group: 'physical',
    badge: '超低摩擦',
    summary: '地滚球一路滑飞、变向刹不住车，禁区混战和贴地低射频发（本场零伤病）。',
    tacticalTip: '上高停球/灵敏球员，多打低平直塞与贴地斩。',
    bountyLabel: '全场射正 ≥ 8 次或单场打进 ≥ 3 球',
    recommendedFormation: '4-3-3',
    recommendedStyle: 'tikiTaka',
  },
  butterfingers_rain: {
    id: 'butterfingers_rain',
    name: '黄油手暴雨',
    group: 'physical',
    badge: '门将脱手',
    summary: '暴雨积水球速骤停，门将接球大幅脱手，禁区随时上演二点球乱战！',
    tacticalTip: '多远射轰门逼脱手，前点堆高抢点/无球跑位前锋补射。',
    bountyLabel: '本队单场打进 ≥ 2 球',
    recommendedFormation: '4-4-2',
    recommendedStyle: 'wingPlay',
  },
  furnace_heat: {
    id: 'furnace_heat',
    name: '酷热烤炉',
    group: 'physical',
    badge: '1.65× 耗体',
    summary: '40°C 灼热赛场体能狂泻不止，主力下半场集体亮红条（本场零伤病）。',
    tacticalTip: '留足强力替补后手收割，或适当控节奏节省体能。',
    bountyLabel: '替补登场球员贡献 ≥ 1 球或 1 助攻（或本队胜出）',
    recommendedFormation: '4-2-3-1',
    recommendedStyle: 'control',
  },
  giant_goal: {
    id: 'giant_goal',
    name: '超级大球门',
    group: 'physical',
    badge: '10.4m 宽门',
    summary: '球门肉眼可见拉宽拉高（10.4m × 2.95m），门将鞭长莫及，经常踢出网球比分！',
    tacticalTip: '放弃慢吞吞倒脚，直接拉满节奏和远射倾向疯狂刷门。',
    bountyLabel: '本队单场打进 ≥ 4 球',
    recommendedFormation: '3-4-3',
    recommendedStyle: 'highPress',
  },
  cage_pitch: {
    id: 'cage_pitch',
    name: '笼式高压小场',
    group: 'physical',
    badge: '80×54m 小场',
    summary: '球场压缩至 80×54m 贴身肉搏，过半场两步即入射程，反抢即单刀！',
    tacticalTip: '重用强壮铁腰与高位反抢，贴身断球就地起脚。',
    bountyLabel: '本队抢断 + 拦截 ≥ 18 次或单场打进 ≥ 3 球',
    recommendedFormation: '4-1-2-1-2',
    recommendedStyle: 'highPress',
  },
  no_offside: {
    id: 'no_offside',
    name: '法外狂徒',
    group: 'rules',
    badge: '无越位 · 无点球',
    summary: '全场取消越位与点球判罚！前锋可以堂而皇之蹲在对方禁区线等大脚偷鸡。',
    tacticalTip: '派极速前锋顶在最前，后场果断长传打身后。',
    bountyLabel: '本队单场打进 ≥ 2 球且获胜',
    recommendedFormation: '4-3-3',
    recommendedStyle: 'longBall',
  },
  infinite_stamina: {
    id: 'infinite_stamina',
    name: '永动机紧逼',
    group: 'rules',
    badge: '无限体力',
    summary: '全员 90 分钟 100% 满体能绝不掉条，双方从开球疯抢到终场哨响！',
    tacticalTip: '压迫线、逼抢强度、比赛节奏全部拉满打极致对攻。',
    bountyLabel: '本队全场跑动领先对手或打进 ≥ 2 球',
    recommendedFormation: '4-3-3',
    recommendedStyle: 'highPress',
  },
  long_shot_night: {
    id: 'long_shot_night',
    name: '重炮美学夜',
    group: 'rules',
    badge: '世界波狂潮',
    summary: '门将抗重炮能力骤降、远射射程大涨，30 米外起脚随时炸裂死角！',
    tacticalTip: '把高射门/高力量攻击手全部摆上首发轮流试脚。',
    bountyLabel: '打进 ≥ 1 记禁区外（≥ 18m）远射破门',
    recommendedFormation: '4-2-3-1',
    recommendedStyle: 'directCounter',
  },
  double_clutch: {
    id: 'double_clutch',
    name: '读秒双倍绝杀',
    group: 'rules',
    badge: '80\'+ 进球×2',
    summary: '第 80 分钟起的每粒常规进球直接按 2 球计入比分！终场前随时一脚逆转！',
    tacticalTip: '前 80 分钟稳扎稳打留体力，末段换生力军全线压上赌绝杀。',
    bountyLabel: '第 80 分钟后打进至少 1 粒双倍进球',
    recommendedFormation: '4-4-2',
    recommendedStyle: 'fluidCounter',
  },
}

const PHYSICAL_MODIFIER_IDS: readonly MutationModifierId[] = [
  'typhoon', 'ice_rink', 'butterfingers_rain', 'furnace_heat', 'giant_goal', 'cage_pitch',
]
const RULE_MODIFIER_IDS: readonly MutationModifierId[] = [
  'no_offside', 'infinite_stamina', 'long_shot_night', 'double_clutch',
]

export const BRAWL_ARCHETYPES: Readonly<Record<BrawlArchetypeId, BrawlArchetypeDef>> = {
  sky_fortress: {
    id: 'sky_fortress',
    name: '重塔空军流',
    shortTag: '高空轰炸',
    summary: '前中后三线巨人林立，传中头球与倒钩统治禁区，脚下偏慢。',
    strengthText: '超级大球门 · 笼式小场 · 黄油手暴雨',
    weaknessText: '零下冰面 · 酷热烤炉',
    formationId: '4-4-2',
    styleId: 'wingPlay',
    color: '#f59e0b',
    boostAttrs: { strength: 220, heading: 4, shooting: 120, tackling: 120 },
    nerfAttrs: { speed: -140, acceleration: -140, agility: -3 },
    bonusHeight: 11,
    signatureSkills: ['lg_bicycle', 'sh_power_header', 'aerial'],
  },
  artillery: {
    id: 'artillery',
    name: '远射炮台流',
    shortTag: '35m 重炮',
    summary: '前腰中场全是重炮手，过了中线就敢拔脚怒射，禁区小配合一般。',
    strengthText: '重炮美学夜 · 台风登陆 · 超级大球门',
    weaknessText: '笼式小场贴身绞杀',
    formationId: '4-2-3-1',
    styleId: 'directCounter',
    color: '#ef4444',
    boostAttrs: { shooting: 260, strength: 150, passing: 100, composure: 3 },
    nerfAttrs: { tackling: -120, dribbling: -100, defPos: -2 },
    signatureSkills: ['lg_super_long_shot', 'lg_cannon_shot', 'long_shot'],
  },
  lightning: {
    id: 'lightning',
    name: '闪电泥鳅流',
    shortTag: '极速反击',
    summary: '全员风驰电掣小快灵，单刀反越位与盘带爆破犀利，空战吃亏。',
    strengthText: '法外狂徒 · 永动机紧逼 · 读秒双倍绝杀',
    weaknessText: '暴雨泥潭 · 重塔高空',
    formationId: '4-3-3',
    styleId: 'fluidCounter',
    color: '#10b981',
    boostAttrs: { speed: 240, acceleration: 240, dribbling: 170, agility: 4, offBall: 3 },
    nerfAttrs: { strength: -180, heading: -4, tackling: -90 },
    bonusHeight: -6,
    signatureSkills: ['st_breakaway', 'ct_offside_trap', 'lg_elastico'],
  },
  iron_press: {
    id: 'iron_press',
    name: '铁血绞肉流',
    shortTag: '疯狂反抢',
    summary: '全队三肺铁血抢断机器，高位窒息逼抢断球即反击，阵地战细腻度稍弱。',
    strengthText: '笼式小场 · 酷热烤炉 · 永动机紧逼',
    weaknessText: '超级大球门对轰',
    formationId: '4-1-2-1-2',
    styleId: 'highPress',
    color: '#6366f1',
    boostAttrs: { tackling: 230, strength: 170, endurance: 4, anticipation: 3, teamwork: 3 },
    nerfAttrs: { dribbling: -140, vision: -2 },
    signatureSkills: ['iron_lung', 'sh_counter_press', 'lg_slide_tackle'],
  },
  tiki_scalpel: {
    id: 'tiki_scalpel',
    name: '手术刀传控流',
    shortTag: '地面渗透',
    summary: '传停带视野拉满，逆风与冰面依然行云流水，但怕大脚偷鸡肉搏。',
    strengthText: '零下冰面 · 台风逆风 · 黄油手暴雨',
    weaknessText: '法外狂徒大脚偷鸡',
    formationId: '4-3-3',
    styleId: 'tikiTaka',
    color: '#06b6d4',
    boostAttrs: { passing: 240, dribbling: 180, firstTouch: 4, vision: 4, decisions: 3 },
    nerfAttrs: { strength: -160, heading: -3 },
    signatureSkills: ['through_ball', 'sh_ball_magnet', 'lg_vision_master'],
  },
}

const ARCHETYPE_IDS: readonly BrawlArchetypeId[] = [
  'sky_fortress', 'artillery', 'lightning', 'iron_press', 'tiki_scalpel',
]

export const BRAWL_RINGERS: readonly BrawlRingerTemplate[] = [
  {
    id: 'r_titan_208',
    codename: '208cm 站桩空霸',
    position: 'ST',
    detailedPosition: 'CF',
    height: 208,
    tagline: '禁区移动灯塔，高球与大球门局制霸头球终结',
    boostAttrs: { strength: 320, shooting: 260, heading: 6 },
    rainbowSkill: 'lg_bicycle',
    synergyModifiers: ['giant_goal', 'cage_pitch', 'butterfingers_rain'],
  },
  {
    id: 'r_cannon_35m',
    codename: '35米移动炮台',
    position: 'CM',
    detailedPosition: 'AMF',
    height: 184,
    tagline: '中圈弧顶就能起脚轰门，顺风台风与重炮夜核武',
    boostAttrs: { shooting: 340, strength: 220, passing: 160, composure: 4 },
    rainbowSkill: 'lg_super_long_shot',
    synergyModifiers: ['long_shot_night', 'typhoon', 'giant_goal'],
  },
  {
    id: 'r_ghost_offside',
    codename: '越位线幽灵',
    position: 'ST',
    detailedPosition: 'CF',
    height: 176,
    tagline: '极限双速与鬼魅跑位，法外狂徒局专吃大脚单刀',
    boostAttrs: { speed: 320, acceleration: 320, shooting: 220, offBall: 6 },
    rainbowSkill: 'lg_peak_striker',
    synergyModifiers: ['no_offside', 'infinite_stamina', 'double_clutch'],
  },
  {
    id: 'r_ice_dancer',
    codename: '冰面华尔兹',
    position: 'W',
    detailedPosition: 'LWF',
    height: 173,
    tagline: '顶级停球与敏捷平衡，冰面与恶劣天气依然稳控',
    boostAttrs: { dribbling: 300, speed: 220, firstTouch: 6, agility: 6 },
    rainbowSkill: 'sh_aux_snow_adapt',
    synergyModifiers: ['ice_rink', 'typhoon'],
  },
  {
    id: 'r_box_fox',
    codename: '门前补射狐狸',
    position: 'ST',
    detailedPosition: 'SS',
    height: 179,
    tagline: '嗅觉拉满专捡脱手二点球，暴雨局刷分机器',
    boostAttrs: { shooting: 280, acceleration: 220, anticipation: 6, offBall: 5 },
    rainbowSkill: 'sh_box_poacher',
    synergyModifiers: ['butterfingers_rain', 'giant_goal'],
  },
  {
    id: 'r_iron_wingback',
    codename: '三肺永动翼卫',
    position: 'W',
    detailedPosition: 'RB',
    height: 180,
    tagline: '满格耐力上下翻飞，酷热烤炉与永动局最佳引擎',
    boostAttrs: { speed: 240, tackling: 220, passing: 180, endurance: 7 },
    rainbowSkill: 'iron_lung',
    synergyModifiers: ['furnace_heat', 'infinite_stamina'],
  },
  {
    id: 'r_cage_butcher',
    codename: '中圈屠夫后腰',
    position: 'CM',
    detailedPosition: 'DMF',
    height: 188,
    tagline: '小场贴身肉搏之王，抢断反击一步到位',
    boostAttrs: { tackling: 320, strength: 280, anticipation: 5, teamwork: 4 },
    rainbowSkill: 'sh_counter_press',
    synergyModifiers: ['cage_pitch', 'no_offside'],
  },
  {
    id: 'r_clutch_80',
    codename: '第80分钟杀手',
    position: 'ST',
    detailedPosition: 'CF',
    height: 182,
    tagline: '大心脏绝杀专家，80分钟后双倍进球核心王牌',
    boostAttrs: { shooting: 300, acceleration: 240, composure: 6, decisions: 5 },
    rainbowSkill: 'lg_clutch',
    synergyModifiers: ['double_clutch', 'furnace_heat'],
  },
  {
    id: 'r_octopus_gk',
    codename: '雨夜章鱼门神',
    position: 'GK',
    detailedPosition: 'GK',
    height: 196,
    tagline: '手控与反应拉满，暴雨脱手与大球门局救命门将',
    boostAttrs: { reflexes: 320, handling: 320, oneOnOne: 260, composure: 240 },
    rainbowSkill: 'lg_peak_keeper',
    synergyModifiers: ['butterfingers_rain', 'giant_goal', 'long_shot_night'],
  },
  {
    id: 'r_long_ball_qb',
    codename: '长传制导四分卫',
    position: 'CM',
    detailedPosition: 'CMF',
    height: 183,
    tagline: '精准制导过顶长传，台风顺风与无越位局发牌机',
    boostAttrs: { passing: 320, vision: 6, decisions: 5, composure: 4 },
    rainbowSkill: 'lg_vision_master',
    synergyModifiers: ['no_offside', 'typhoon'],
  },
  {
    id: 'r_low_drive_winger',
    codename: '贴地斩快刀边锋',
    position: 'W',
    detailedPosition: 'RWF',
    height: 175,
    tagline: '边路内切贴地爆射，冰面与暴雨低平球无解',
    boostAttrs: { shooting: 260, speed: 260, dribbling: 220, agility: 4 },
    rainbowSkill: 'lg_low_drive',
    synergyModifiers: ['ice_rink', 'butterfingers_rain'],
  },
  {
    id: 'r_allround_captain',
    codename: '全能救火队长',
    position: 'CM',
    detailedPosition: 'CMF',
    height: 184,
    tagline: '攻防一体不惧任何天气，双词条混战定海神针',
    boostAttrs: { passing: 220, tackling: 220, shooting: 180, strength: 180, endurance: 4, composure: 4 },
    rainbowSkill: 'sh_aux_mud_adapt',
    synergyModifiers: ['furnace_heat', 'cage_pitch', 'double_clutch'],
  },
]

const AI_TEAM_NAMES = [
  '混沌风暴联', '狂风重炮手', '冰川流浪者', '铁笼竞技',
  '逆转奇迹队', '闪电街头联', '禁区轰炸机', '绝杀狂想曲',
]

const SQUAD_SLOTS: readonly { pos: Position; det: DetailedPosition; starter: boolean }[] = [
  { pos: 'GK', det: 'GK', starter: true },
  { pos: 'CB', det: 'CB', starter: true },
  { pos: 'CB', det: 'CB', starter: true },
  { pos: 'W', det: 'LB', starter: true },
  { pos: 'W', det: 'RB', starter: true },
  { pos: 'CM', det: 'DMF', starter: true },
  { pos: 'CM', det: 'CMF', starter: true },
  { pos: 'CM', det: 'AMF', starter: true },
  { pos: 'W', det: 'LWF', starter: true },
  { pos: 'W', det: 'RWF', starter: true },
  { pos: 'ST', det: 'CF', starter: true },
  // 7 替补（含 1 门将 + 覆盖各线工具人）
  { pos: 'GK', det: 'GK', starter: false },
  { pos: 'CB', det: 'CB', starter: false },
  { pos: 'W', det: 'LB', starter: false },
  { pos: 'CM', det: 'CMF', starter: false },
  { pos: 'W', det: 'RWF', starter: false },
  { pos: 'ST', det: 'CF', starter: false },
  { pos: 'ST', det: 'SS', starter: false },
]

export function isMutationBrawlUnlocked(seasonIndex: number): boolean {
  return Math.floor(seasonIndex) >= MUTATION_BRAWL_MIN_SEASON
}

function clampAttr(key: AttrKey, value: number, isGk: boolean): number {
  return isMainAttr(key, isGk) ? Math.max(200, Math.min(1480, Math.round(value))) : Math.max(4, Math.min(20, Math.round(value)))
}

function applyArchetypeToPlayer(player: Player, arch: BrawlArchetypeDef, isStarter: boolean): Player {
  const isGk = player.positions.GK > 0
  const next = structuredClone(player)
  const scale = isStarter ? 1 : 0.75
  if (!isGk) {
    for (const [k, delta] of Object.entries(arch.boostAttrs) as [AttrKey, number][]) {
      next.attrs[k] = clampAttr(k, (next.attrs[k] ?? 600) + delta * scale, false)
    }
    for (const [k, delta] of Object.entries(arch.nerfAttrs) as [AttrKey, number][]) {
      next.attrs[k] = clampAttr(k, (next.attrs[k] ?? 600) + delta * scale, false)
    }
    if (arch.bonusHeight) next.height = Math.max(166, Math.min(206, Math.round((next.height ?? 180) + arch.bonusHeight)))
    if (isStarter) {
      const skill = arch.signatureSkills[0]
      if (skill && !next.skills.includes(skill)) {
        next.skills = [skill, ...next.skills].slice(0, 4)
        next.skillTiers = { ...(next.skillTiers ?? {}), [skill]: 'gold' }
      }
    }
  }
  next.baseAttrs = { ...next.attrs }
  return next
}

function buildArchetypeSquad(seed: number, prefix: string, archetypeId: BrawlArchetypeId): Player[] {
  const arch = BRAWL_ARCHETYPES[archetypeId]
  return SQUAD_SLOTS.map((slot, idx) => {
    const targetCa = slot.starter ? 1020 : 930
    const raw = createRandomPlayer({
      seed: splitSeed(seed, `${prefix}-${idx}`),
      position: slot.pos,
      detailedPosition: slot.det,
      tier: 1,
      targetBaseCa: targetCa,
    })
    raw.id = `${prefix}-p${idx + 1}`
    raw.age = 22 + (idx % 6)
    return applyArchetypeToPlayer(raw, arch, slot.starter)
  })
}

function buildArchetypeLineup(squad: Player[], arch: BrawlArchetypeDef): Lineup {
  const lineup = autoFillLineup(squad, arch.formationId)
  lineup.tacticalStyle = arch.styleId
  const preset = STYLES[arch.styleId]
  if (preset) lineup.tacticalInstructions = structuredClone(preset.instructions)
  return lineup
}

function buildRingerPlayer(seed: number, round: number, tpl: BrawlRingerTemplate): Player {
  const raw = createRandomPlayer({
    seed: splitSeed(seed, `ringer-${round}-${tpl.id}`),
    position: tpl.position,
    detailedPosition: tpl.detailedPosition,
    tier: 1,
    targetBaseCa: 1120,
  })
  const isGk = tpl.position === 'GK'
  raw.id = `brawl-r${round}-${tpl.id}`
  raw.name = tpl.codename
  raw.height = tpl.height
  raw.age = 24
  for (const [k, delta] of Object.entries(tpl.boostAttrs) as [AttrKey, number][]) {
    raw.attrs[k] = clampAttr(k, (raw.attrs[k] ?? 700) + delta, isGk)
  }
  raw.skills = [tpl.rainbowSkill, ...raw.skills.filter((s) => s !== tpl.rainbowSkill)].slice(0, 4)
  raw.skillTiers = { ...(raw.skillTiers ?? {}), [tpl.rainbowSkill]: 'rainbow' }
  raw.baseAttrs = { ...raw.attrs }
  return raw
}

function shuffleWithRng<T>(items: readonly T[], rng: PCG32): T[] {
  const arr = [...items]
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng.float() * (i + 1))
    const tmp = arr[i]!
    arr[i] = arr[j]!
    arr[j] = tmp
  }
  return arr
}

/** 生成 4 轮词条表：第 1–3 轮各 1 条不重复词条；第 4 轮从物理场地组 + 规则计分组正交各抽 1 条，并显式禁止互斥对。 */
export function generateBrawlScheduleModifiers(seed: number): Record<number, MutationModifierId[]> {
  const rng = new PCG32(splitSeed(seed, 'brawl-mods'))
  const phys = shuffleWithRng(PHYSICAL_MODIFIER_IDS, rng)
  const rules = shuffleWithRng(RULE_MODIFIER_IDS, rng)
  // 第 1–3 轮：2 条物理场地 + 1 条规则（或 1 条物理 + 2 条规则），保证节奏丰富不单调
  const twoPhys = rng.float() < 0.55
  const r1to3: MutationModifierId[] = twoPhys
    ? [phys[0]!, rules[0]!, phys[1]!]
    : [rules[0]!, phys[0]!, rules[1]!]
  const shuffled1to3 = shuffleWithRng(r1to3, rng)

  // 第 4 轮：从未在 1–3 轮出现过的物理组与规则组中各挑 1 条正交组合，禁止 furnace_heat + infinite_stamina
  const used = new Set(shuffled1to3)
  const remPhys = phys.filter((m) => !used.has(m))
  const remRules = rules.filter((m) => !used.has(m))
  let r4Phys = remPhys[0] ?? phys[phys.length - 1]!
  let r4Rule = remRules[0] ?? rules[rules.length - 1]!
  if (r4Phys === 'furnace_heat' && r4Rule === 'infinite_stamina') {
    r4Rule = remRules.find((m) => m !== 'infinite_stamina')
      ?? rules.find((m) => m !== 'infinite_stamina')!
  }
  return {
    1: [shuffled1to3[0]!],
    2: [shuffled1to3[1]!],
    3: [shuffled1to3[2]!],
    4: [r4Phys, r4Rule],
  }
}

export function buildRingerChoices(
  seed: number,
  round: number,
  nextModifiers: readonly MutationModifierId[],
  excludeTemplateIds: ReadonlySet<string>,
): BrawlRingerOption[] {
  const rng = new PCG32(splitSeed(seed, `ringers-${round}`))
  const pool = BRAWL_RINGERS.filter((t) => !excludeTemplateIds.has(t.id))
  const synergy = shuffleWithRng(
    pool.filter((t) => t.synergyModifiers.some((m) => nextModifiers.includes(m))),
    rng,
  )
  const others = shuffleWithRng(
    pool.filter((t) => !t.synergyModifiers.some((m) => nextModifiers.includes(m))),
    rng,
  )
  const picked: BrawlRingerTemplate[] = []
  if (synergy[0]) picked.push(synergy[0])
  for (const item of [...synergy.slice(1), ...others]) {
    if (picked.length >= 3) break
    picked.push(item)
  }
  return picked.map((tpl) => ({
    templateId: tpl.id,
    codename: tpl.codename,
    tagline: tpl.tagline,
    synergyModifiers: [...tpl.synergyModifiers],
    player: buildRingerPlayer(seed, round, tpl),
  }))
}

/** 将当轮变异词条编译成引擎直接消费的环境、PitchSpec、PesRules 与 BrawlMeta。 */
export function buildBrawlMatchConfig(
  modifiers: readonly MutationModifierId[],
  seed: number,
  durationSeconds = BRAWL_MATCH_DURATION,
): {
  environment: MatchEnvironment
  pitchSpec: PitchSpec
  pesRules: Partial<PesRules>
  brawlMeta: MatchBrawlMeta
} {
  let env: MatchEnvironment = structuredClone(STANDARD_MATCH_ENVIRONMENT)
  const overrides: NonNullable<MatchEnvironment['brawlOverrides']> = { injuryScale: 0 }
  const pitchOverrides: { length?: number; width?: number; goalHalf?: number; goalHeight?: number } = {}
  const pesRules: Partial<PesRules> = { ...GAME_RULES }
  let doubleClutchAfterClock: number | undefined

  const modNames = modifiers.map((id) => BRAWL_MODIFIERS[id].name).join(' + ')

  for (const mod of modifiers) {
    switch (mod) {
      case 'typhoon': {
        const dir = (seed & 1) === 0 ? 'S' : 'N'
        env = {
          ...env,
          id: 'brawl-typhoon',
          windDir: dir,
          windSpeed: 32,
          weather: 'rain',
          surface: 'grass',
        }
        overrides.windX = dir === 'S' ? 32 : -32
        overrides.windY = 0
        overrides.windAccel = 0.085
        break
      }
      case 'ice_rink': {
        env = {
          ...env,
          id: 'brawl-ice',
          weather: 'snow',
          surface: 'snow',
          temperature: -6,
        }
        overrides.groundDecelScale = 0.42
        overrides.receptionScale = 0.86
        overrides.playerStartScale = 0.88
        overrides.hiVisBall = true
        break
      }
      case 'butterfingers_rain': {
        env = {
          ...env,
          id: 'brawl-rain',
          weather: 'rain',
          surface: 'mud',
        }
        overrides.groundDecelScale = 1.45
        overrides.keeperCatchDelta = -0.18
        overrides.receptionScale = 0.90
        break
      }
      case 'furnace_heat': {
        env = {
          ...env,
          id: 'brawl-heat',
          temperature: 40,
        }
        overrides.staminaDrainScale = 1.65
        break
      }
      case 'giant_goal': {
        pitchOverrides.goalHalf = 5.20
        pitchOverrides.goalHeight = 2.95
        break
      }
      case 'cage_pitch': {
        pitchOverrides.length = 80
        pitchOverrides.width = 54
        break
      }
      case 'no_offside': {
        pesRules.offside = false
        pesRules.penalties = false
        break
      }
      case 'infinite_stamina': {
        pesRules.fatigue = 'distance'
        pesRules.fatiguePerMeter = 0
        break
      }
      case 'long_shot_night': {
        pesRules.normalShotGoalBase = 0.30
        pesRules.shotDecisionCaution = 0.35
        pesRules.longShotBoost = true
        break
      }
      case 'double_clutch': {
        doubleClutchAfterClock = Math.round(durationSeconds * (80 / 90))
        break
      }
    }
  }

  env.version = MATCH_ENVIRONMENT_VERSION
  env.label = `乱斗 · ${modNames}`
  env.subtitle = modifiers.map((id) => BRAWL_MODIFIERS[id].badge).join(' · ')
  env.brawlOverrides = overrides
  const pitchSpec = makeBrawlPitch(durationSeconds, pitchOverrides)
  if (!modifiers.includes('infinite_stamina') && pesRules.fatiguePerMeter === undefined) {
    pesRules.fatiguePerMeter = GAME_FATIGUE_PER_METER
  }
  const brawlMeta: MatchBrawlMeta = {
    modifiers: [...modifiers],
    ...(doubleClutchAfterClock !== undefined ? { doubleClutchAfterClock } : {}),
    ...(Object.keys(pitchOverrides).length > 0
      ? { pitchDims: { length: pitchSpec.L, width: pitchSpec.W, goalHalf: pitchSpec.GOAL_HALF, goalHeight: pitchSpec.GOAL_H } }
      : {}),
  }
  return { environment: env, pitchSpec, pesRules, brawlMeta }
}

export function applyDoubleClutchScoring(
  record: MatchRecord,
  modifiers: readonly MutationModifierId[],
): { score: { home: number; away: number }; rawScore: { home: number; away: number }; doubleClutchGoals: { home: number; away: number } } {
  const rawScore = record.brawlMeta?.rawScore
    ? { home: record.brawlMeta.rawScore.home, away: record.brawlMeta.rawScore.away }
    : { home: record.score.home, away: record.score.away }
  const doubleClutchGoals = { home: 0, away: 0 }
  if (!modifiers.includes('double_clutch')) {
    return { score: { ...rawScore }, rawScore, doubleClutchGoals }
  }
  const thresholdClock = (record.durationSeconds || BRAWL_MATCH_DURATION) * (80 / 90)
  for (const g of record.goalDetails ?? []) {
    if (Number.isFinite(g.clock) && g.clock >= thresholdClock) {
      doubleClutchGoals[g.side] += 1
    }
  }
  const score = {
    home: rawScore.home + doubleClutchGoals.home,
    away: rawScore.away + doubleClutchGoals.away,
  }
  record.brawlMeta = {
    ...(record.brawlMeta ?? { modifiers: [...modifiers] }),
    rawScore: { ...rawScore },
  }
  record.score = { ...score }
  return { score, rawScore, doubleClutchGoals }
}

export function evaluateModifierBounties(
  modifiers: readonly MutationModifierId[],
  record: MatchRecord,
  score: { home: number; away: number },
  doubleClutchGoals: { home: number; away: number },
): string[] {
  const achieved: string[] = []
  const homeStats = record.playerStats.filter((s) => s.side === 'home')
  const homeGoals = score.home
  const homeLongGoal = (record.goalDetails ?? []).some((g) => g.side === 'home' && g.distance >= 18)
  const homeShotsOn = homeStats.reduce((s, p) => s + (p.shotsOnTarget ?? 0), 0)
  const homeTacklesInt = homeStats.reduce((s, p) => s + p.tackles + p.interceptions, 0)
  const homeDist = homeStats.reduce((s, p) => s + p.distance, 0)
  const awayDist = record.playerStats.filter((s) => s.side === 'away').reduce((s, p) => s + p.distance, 0)
  const subContribution = homeStats.some((p) => (p.onMinute ?? 0) > 0 && (p.goals > 0 || (p.assists ?? 0) > 0))

  for (const mod of modifiers) {
    let ok = false
    switch (mod) {
      case 'typhoon': ok = homeLongGoal || homeGoals >= 3; break
      case 'ice_rink': ok = homeShotsOn >= 8 || homeGoals >= 3; break
      case 'butterfingers_rain': ok = homeGoals >= 2; break
      case 'furnace_heat': ok = subContribution || score.home > score.away; break
      case 'giant_goal': ok = homeGoals >= 4; break
      case 'cage_pitch': ok = homeTacklesInt >= 18 || homeGoals >= 3; break
      case 'no_offside': ok = homeGoals >= 2 && score.home > score.away; break
      case 'infinite_stamina': ok = homeDist >= awayDist || homeGoals >= 2; break
      case 'long_shot_night': ok = homeLongGoal; break
      case 'double_clutch': ok = doubleClutchGoals.home >= 1; break
    }
    if (ok) achieved.push(BRAWL_MODIFIERS[mod].name)
  }
  return achieved
}

export function gradeForBrawlScore(totalScore: number, rank: number): BrawlGrade {
  if (totalScore >= BRAWL_GRADE_REWARDS.S.minScore || (rank === 1 && totalScore >= 135)) return 'S'
  if (totalScore >= BRAWL_GRADE_REWARDS.A.minScore) return 'A'
  if (totalScore >= BRAWL_GRADE_REWARDS.B.minScore) return 'B'
  if (totalScore >= BRAWL_GRADE_REWARDS.C.minScore) return 'C'
  return 'D'
}

function gradeRank(grade: BrawlGrade | undefined): number {
  return grade ? BRAWL_GRADE_ORDER.indexOf(grade) : -1
}

export function ensureMutationBrawlState(
  existing: MutationBrawlState | undefined,
  seasonIndex: number,
): MutationBrawlState {
  if (existing && existing.seasonIndex === seasonIndex) return existing
  return {
    seasonIndex,
    periodsStarted: 0,
    periodsCompleted: 0,
    bestScore: 0,
    bOrHigherCount: 0,
    paidGold: 0,
    paidShopPoints: 0,
    periodSummaries: [],
  }
}

export function createMutationBrawlPeriod(
  worldSeed: number,
  seasonIndex: number,
  periodIndex: 1 | 2 | 3,
  clubName: string,
): MutationBrawlPeriod {
  const periodSeed = splitSeed(worldSeed, `s${seasonIndex}-brawl-p${periodIndex}`)
  const rng = new PCG32(periodSeed)
  const archPool = shuffleWithRng(ARCHETYPE_IDS, rng)
  const chosenThree = archPool.slice(0, 3)

  const archetypeChoices: BrawlArchetypeOption[] = chosenThree.map((id) => {
    const def = BRAWL_ARCHETYPES[id]
    const previewSquad = buildArchetypeSquad(periodSeed, `preview-${id}`, id)
    return {
      id,
      name: def.name,
      shortTag: def.shortTag,
      summary: def.summary,
      strengthText: def.strengthText,
      weaknessText: def.weaknessText,
      formationId: def.formationId,
      styleId: def.styleId,
      color: def.color,
      previewPlayers: previewSquad.slice(0, 11)
        .sort((a, b) => caOf(b.attrs, b.positions.GK > 0) - caOf(a.attrs, a.positions.GK > 0))
        .slice(0, 3)
        .map((p) => ({
          id: p.id,
          name: p.name,
          position: (p.positionProfile?.primary ?? 'CMF') as DetailedPosition,
          ca: Math.round(caOf(p.attrs, p.positions.GK > 0)),
          height: p.height ?? 180,
          skills: [...p.skills],
        })),
    }
  })

  const aiNames = shuffleWithRng(AI_TEAM_NAMES, rng).slice(0, 7)
  const aiTeams: BrawlAiTeamState[] = aiNames.map((name, idx) => {
    const archId = ARCHETYPE_IDS[(idx + periodIndex) % ARCHETYPE_IDS.length]!
    const arch = BRAWL_ARCHETYPES[archId]
    const players = buildArchetypeSquad(periodSeed, `ai-${idx + 1}`, archId)
    return {
      id: `brawl-ai-${idx + 1}`,
      name,
      archetype: archId,
      color: arch.color,
      players,
      lineup: buildArchetypeLineup(players, arch),
    }
  })

  const shuffledOpps = shuffleWithRng(aiTeams.map((t) => t.id), rng)
  const opponentSchedule: Record<number, string> = {
    1: shuffledOpps[0]!,
    2: shuffledOpps[1]!,
    3: shuffledOpps[2]!,
    4: shuffledOpps[3]!,
  }
  const scheduleModifiers = generateBrawlScheduleModifiers(periodSeed)

  const standings: BrawlStandingRow[] = [
    { teamId: 'player', name: clubName, archetype: chosenThree[0]!, isPlayer: true, pts: 0, gf: 0, ga: 0, w: 0, d: 0, l: 0 },
    ...aiTeams.map((t) => ({ teamId: t.id, name: t.name, archetype: t.archetype, isPlayer: false, pts: 0, gf: 0, ga: 0, w: 0, d: 0, l: 0 })),
  ]

  return {
    periodIndex,
    seed: periodSeed,
    phase: 'pick_archetype',
    round: 1,
    scheduleModifiers,
    opponentSchedule,
    archetypeChoices,
    squad: [],
    aiTeams,
    pickedRingerTemplateIds: [],
    standings,
    roundHistory: [],
    totalScore: 0,
  }
}

function sortStandings(rows: BrawlStandingRow[]): BrawlStandingRow[] {
  return [...rows].sort((a, b) =>
    b.pts - a.pts
    || (b.gf - b.ga) - (a.gf - a.ga)
    || b.gf - a.gf
    || (a.isPlayer ? -1 : b.isPlayer ? 1 : a.teamId.localeCompare(b.teamId)),
  )
}

function simulateBackgroundAiMatches(period: MutationBrawlPeriod, round: number, playerOppId: string): void {
  const rng = new PCG32(splitSeed(period.seed, `bg-r${round}`))
  const others = period.aiTeams.filter((t) => t.id !== playerOppId)
  const mods = period.scheduleModifiers[round] ?? []
  const highScoring = mods.includes('giant_goal') || mods.includes('long_shot_night') || mods.includes('double_clutch')
  for (let i = 0; i + 1 < others.length; i += 2) {
    const a = others[i]!
    const b = others[i + 1]!
    const baseGoals = highScoring ? 2.4 : 1.5
    const ga = Math.min(7, Math.floor(rng.float() * (baseGoals + 2.2)))
    const gb = Math.min(7, Math.floor(rng.float() * (baseGoals + 2.2)))
    const rowA = period.standings.find((r) => r.teamId === a.id)!
    const rowB = period.standings.find((r) => r.teamId === b.id)!
    rowA.gf += ga; rowA.ga += gb
    rowB.gf += gb; rowB.ga += ga
    if (ga > gb) { rowA.pts += 3; rowA.w += 1; rowB.l += 1 }
    else if (gb > ga) { rowB.pts += 3; rowB.w += 1; rowA.l += 1 }
    else { rowA.pts += 1; rowA.d += 1; rowB.pts += 1; rowB.d += 1 }
  }
}

export function startBrawlPeriod(game: GameState): { ok: true; state: MutationBrawlState } | { ok: false; error: string } {
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  if (!isMutationBrawlUnlocked(seasonIndex)) {
    return { ok: false, error: `绿茵变异大乱斗将于第 ${MUTATION_BRAWL_MIN_SEASON} 赛季开放` }
  }
  const ev = game.seasonEvents
  const state = ensureMutationBrawlState(ev?.mutationBrawl, seasonIndex)
  if (state.activePeriod && state.activePeriod.phase !== 'finished' && !state.activePeriod.abandoned) {
    return { ok: false, error: '当前已有进行中的乱斗期次，请先完赛或弃权' }
  }
  if (state.periodsStarted >= MUTATION_BRAWL_PERIODS) {
    return { ok: false, error: `本赛季全部 ${MUTATION_BRAWL_PERIODS} 期绿茵变异大乱斗已用完` }
  }
  const nextIndex = (state.periodsStarted + 1) as 1 | 2 | 3
  state.periodsStarted = nextIndex
  state.activePeriod = createMutationBrawlPeriod(game.seed, seasonIndex, nextIndex, game.clubName)
  if (game.seasonEvents) game.seasonEvents.mutationBrawl = state
  return { ok: true, state }
}

export function chooseBrawlArchetype(
  state: MutationBrawlState,
  archetypeId: BrawlArchetypeId,
): { ok: true; period: MutationBrawlPeriod } | { ok: false; error: string } {
  const period = state.activePeriod
  if (!period || period.phase !== 'pick_archetype') return { ok: false, error: '当前不在流派选队阶段' }
  if (!period.archetypeChoices.some((c) => c.id === archetypeId)) return { ok: false, error: '该流派不在本期 3 选 1 名单中' }
  const def = BRAWL_ARCHETYPES[archetypeId]
  period.chosenArchetype = archetypeId
  period.squad = buildArchetypeSquad(period.seed, `player-${archetypeId}`, archetypeId)
  period.lineup = buildArchetypeLineup(period.squad, def)
  const selfRow = period.standings.find((r) => r.isPlayer)
  if (selfRow) selfRow.archetype = archetypeId
  period.phase = 'prep'
  return { ok: true, period }
}

export function pickBrawlRinger(
  state: MutationBrawlState,
  templateId: string,
  dropPlayerId?: string,
): { ok: true; period: MutationBrawlPeriod } | { ok: false; error: string } {
  const period = state.activePeriod
  if (!period || period.phase !== 'pick_ringer') return { ok: false, error: '当前不在奇兵招募阶段' }
  const option = period.ringerChoices?.find((r) => r.templateId === templateId)
  if (!option) return { ok: false, error: '所选变异奇兵不在本期候选名单中' }

  const starters = new Set((period.lineup?.starters ?? []).map((s) => s.playerId))
  const gks = period.squad.filter((p) => p.positions.GK > 0)
  let dropIdx = dropPlayerId ? period.squad.findIndex((p) => p.id === dropPlayerId) : -1
  if (dropIdx >= 0) {
    const target = period.squad[dropIdx]!
    if (target.positions.GK > 0 && option.player.positions.GK <= 0 && gks.length <= 1) {
      return { ok: false, error: '至少须保留 1 名门将' }
    }
  } else {
    // 默认替换 1 名非首发的低 CA 替补（不把唯一门将换空）
    const benchCandidates = period.squad
      .map((p, idx) => ({ p, idx, ca: caOf(p.attrs, p.positions.GK > 0) }))
      .filter((item) => !starters.has(item.p.id) && !(item.p.positions.GK > 0 && option.player.positions.GK <= 0 && gks.length <= 1))
      .sort((a, b) => a.ca - b.ca)
    dropIdx = benchCandidates[0]?.idx ?? period.squad.length - 1
  }

  const dropped = period.squad[dropIdx]!
  const incoming = structuredClone(option.player)
  period.squad[dropIdx] = incoming
  period.pickedRingerTemplateIds.push(option.templateId)
  if (period.lineup) {
    // 若被替下的人原在首发，用新奇兵或自动修复阵容；若在替补，直接把奇兵放进替补并同步自动推荐
    const nextBench = period.lineup.bench.filter((id) => id !== dropped.id)
    if (!period.lineup.starters.some((s) => s.playerId === incoming.id)) {
      if (period.lineup.starters.some((s) => s.playerId === dropped.id)) {
        period.lineup = autoFillLineup(period.squad, period.lineup.formationId)
      } else {
        period.lineup.bench = [incoming.id, ...nextBench].slice(0, 7)
      }
    }
    period.lineup = repairLineup(period.squad, period.lineup).lineup
  }
  period.ringerChoices = undefined
  period.phase = 'prep'
  return { ok: true, period }
}

export function updateBrawlLineup(
  state: MutationBrawlState,
  input: {
    formationId?: ElevenFormationId
    tacticalStyle?: StyleId
    autoRecommend?: boolean
    swapPlayerIds?: [string, string]
    lineup?: Lineup
  },
): { ok: true; lineup: Lineup } | { ok: false; error: string } {
  const period = state.activePeriod
  if (!period || period.phase !== 'prep' || !period.lineup) return { ok: false, error: '当前不可调整乱斗阵容' }
  const roundMods = period.scheduleModifiers[period.round] ?? []
  let next = structuredClone(period.lineup)

  if (input.autoRecommend) {
    const primaryMod = BRAWL_MODIFIERS[roundMods[0] ?? 'giant_goal']
    next = autoFillLineup(period.squad, primaryMod.recommendedFormation)
    next.tacticalStyle = primaryMod.recommendedStyle
    const preset = STYLES[primaryMod.recommendedStyle]
    if (preset) next.tacticalInstructions = structuredClone(preset.instructions)
  } else if (input.lineup) {
    next = repairLineup(period.squad, input.lineup).lineup
  } else {
    if (input.formationId) {
      next = autoFillLineup(period.squad, input.formationId)
      if (period.lineup.tacticalStyle) next.tacticalStyle = period.lineup.tacticalStyle
      if (period.lineup.tacticalInstructions) next.tacticalInstructions = structuredClone(period.lineup.tacticalInstructions)
    }
    if (input.tacticalStyle && STYLES[input.tacticalStyle]) {
      next.tacticalStyle = input.tacticalStyle
      next.tacticalInstructions = structuredClone(STYLES[input.tacticalStyle].instructions)
    }
    if (input.swapPlayerIds && input.swapPlayerIds.length === 2) {
      const [idA, idB] = input.swapPlayerIds
      const sA = next.starters.findIndex((s) => s.playerId === idA)
      const sB = next.starters.findIndex((s) => s.playerId === idB)
      const bA = next.bench.indexOf(idA)
      const bB = next.bench.indexOf(idB)
      if (sA >= 0 && sB >= 0) {
        const tmp = next.starters[sA]!.playerId
        next.starters[sA]!.playerId = next.starters[sB]!.playerId
        next.starters[sB]!.playerId = tmp
      } else if (sA >= 0 && bB >= 0) {
        next.starters[sA]!.playerId = idB
        next.bench[bB] = idA
      } else if (sB >= 0 && bA >= 0) {
        next.starters[sB]!.playerId = idA
        next.bench[bA] = idB
      }
    }
    next = repairLineup(period.squad, next).lineup
  }

  period.lineup = next
  return { ok: true, lineup: next }
}

function createRoundMatchEngine(game: GameState, period: MutationBrawlPeriod): {
  engine: PesEngine
  opponent: BrawlAiTeamState
  modifiers: MutationModifierId[]
  brawlMeta: MatchBrawlMeta
  matchSeed: number
  environment: MatchEnvironment
  playerLineup: Lineup
} {
  const oppId = period.opponentSchedule[period.round]!
  const opponent = period.aiTeams.find((t) => t.id === oppId)!
  const modifiers = period.scheduleModifiers[period.round] ?? []
  const matchSeed = splitSeed(period.seed, `match-r${period.round}`)
  const cfg = buildBrawlMatchConfig(modifiers, matchSeed, BRAWL_MATCH_DURATION)

  const playerLineup = repairLineup(period.squad, period.lineup ?? autoFillLineup(period.squad, '4-4-2')).lineup
  const oppLineup = repairLineup(opponent.players, opponent.lineup).lineup
  const playerColor = BRAWL_ARCHETYPES[period.chosenArchetype ?? 'lightning'].color
  const homeInput = teamInputFromLineup(period.squad, playerLineup, {
    id: 'player',
    name: game.clubName,
    color: playerColor,
    accent: '#ffffff',
  })
  const awayInput = teamInputFromLineup(opponent.players, oppLineup, {
    id: opponent.id,
    name: opponent.name,
    color: opponent.color,
    accent: '#ffffff',
  })

  const engine = new PesEngine({
    seed: matchSeed,
    home: homeInput,
    away: awayInput,
    knockout: false,
    durationSeconds: BRAWL_MATCH_DURATION,
    offside: cfg.pesRules.offside ?? true,
    noInjuries: true,
    environment: cfg.environment,
    pitchSpec: cfg.pitchSpec,
    pesRules: cfg.pesRules,
    brawlMeta: cfg.brawlMeta,
  })
  return { engine, opponent, modifiers, brawlMeta: cfg.brawlMeta, matchSeed, environment: cfg.environment, playerLineup }
}

function awardSeasonDiffRewards(
  game: GameState,
  state: MutationBrawlState,
  grade: BrawlGrade,
): { goldDelta: number; shopPointsDelta: number; decalUnlockedNow: boolean; titleUnlockedNow: boolean; bookUnlockedNow: boolean } {
  const target = BRAWL_GRADE_REWARDS[grade]
  const goldDelta = Math.max(0, target.gold - state.paidGold)
  const shopPointsDelta = Math.max(0, target.shopPoints - state.paidShopPoints)
  if (goldDelta > 0) {
    economyOf(game).balance += goldDelta
    state.paidGold += goldDelta
  }
  if (shopPointsDelta > 0) {
    ensureShop(game)
    game.shop!.points += shopPointsDelta
    state.paidShopPoints += shopPointsDelta
  }
  let decalUnlockedNow = false
  let titleUnlockedNow = false
  if (gradeRank(grade) >= gradeRank('C') && !state.decalUnlocked) {
    unlockKitDecal(game, BRAWL_DECAL_ARC)
    state.decalUnlocked = true
    decalUnlockedNow = true
  }
  if (grade === 'S' && !state.titleUnlocked) {
    unlockClubTitle(game, BRAWL_TITLE_CHAOS_LORD)
    state.titleUnlocked = true
    titleUnlockedNow = true
  }
  if (gradeRank(grade) >= gradeRank('B')) {
    state.bOrHigherCount += 1
  }
  let bookUnlockedNow = false
  if (!state.bookUnlocked && (gradeRank(grade) >= gradeRank('A') || state.bOrHigherCount >= 2)) {
    state.bookUnlocked = true
    bookUnlockedNow = true
  }
  if (gradeRank(grade) > gradeRank(state.bestGrade)) {
    state.bestGrade = grade
  }
  return { goldDelta, shopPointsDelta, decalUnlockedNow, titleUnlockedNow, bookUnlockedNow }
}

export function settleBrawlRoundWithRecord(
  game: GameState,
  state: MutationBrawlState,
  record: MatchRecord,
  opponent: BrawlAiTeamState,
  modifiers: readonly MutationModifierId[],
  brawlMeta: MatchBrawlMeta,
  now: number,
): {
  roundRecord: BrawlRoundRecord
  periodFinished: boolean
  rewards?: { goldDelta: number; shopPointsDelta: number; decalUnlockedNow: boolean; titleUnlockedNow: boolean; bookUnlockedNow: boolean }
} {
  const period = state.activePeriod!
  record.brawlMeta = {
    ...brawlMeta,
    ...(record.brawlMeta?.rawScore ? { rawScore: record.brawlMeta.rawScore } : {}),
  }
  const { score, rawScore, doubleClutchGoals } = applyDoubleClutchScoring(record, modifiers)
  const bountyAchieved = evaluateModifierBounties(modifiers, record, score, doubleClutchGoals)

  const resultPts = score.home > score.away ? 30 : score.home === score.away ? 15 : 5
  const goalsPts = Math.min(15, score.home * 3)
  const bountyPts = Math.min(10, bountyAchieved.length * 5)
  const total = resultPts + goalsPts + bountyPts

  const roundRecord: BrawlRoundRecord = {
    round: period.round,
    modifiers: [...modifiers],
    opponentId: opponent.id,
    opponentName: opponent.name,
    opponentArchetype: opponent.archetype,
    score,
    rawScore,
    doubleClutchGoals,
    pointsEarned: { result: resultPts, goals: goalsPts, bounty: bountyPts, total },
    bountyAchieved,
    record,
  }
  period.roundHistory.push(roundRecord)
  period.totalScore += total

  // 更新玩家与对手的 8 队积分榜，再模拟其余 6 支 AI 间的 3 场比赛
  const selfRow = period.standings.find((r) => r.isPlayer)!
  const oppRow = period.standings.find((r) => r.teamId === opponent.id)!
  selfRow.gf += score.home; selfRow.ga += score.away
  oppRow.gf += score.away; oppRow.ga += score.home
  if (score.home > score.away) { selfRow.pts += 3; selfRow.w += 1; oppRow.l += 1 }
  else if (score.away > score.home) { oppRow.pts += 3; oppRow.w += 1; selfRow.l += 1 }
  else { selfRow.pts += 1; selfRow.d += 1; oppRow.pts += 1; oppRow.d += 1 }
  simulateBackgroundAiMatches(period, period.round, opponent.id)
  period.standings = sortStandings(period.standings)

  if (period.round >= MUTATION_BRAWL_ROUNDS) {
    const playerRank = period.standings.findIndex((r) => r.isPlayer) + 1
    const grade = gradeForBrawlScore(period.totalScore, playerRank)
    period.grade = grade
    period.phase = 'finished'
    period.completedAt = now
    state.periodsCompleted += 1
    state.bestScore = Math.max(state.bestScore, period.totalScore)
    state.periodSummaries.push({
      periodIndex: period.periodIndex,
      archetype: period.chosenArchetype,
      totalScore: period.totalScore,
      grade,
      rank: playerRank,
      completedAt: now,
    })
    const rewards = awardSeasonDiffRewards(game, state, grade)
    return { roundRecord, periodFinished: true, rewards }
  }

  // 进入下一轮的赛间奇兵选择（先揭示下一轮词条，再给 3 选 1 奇兵）
  period.round = (period.round + 1) as 1 | 2 | 3 | 4
  const nextMods = period.scheduleModifiers[period.round] ?? []
  period.ringerChoices = buildRingerChoices(
    period.seed,
    period.round,
    nextMods,
    new Set(period.pickedRingerTemplateIds),
  )
  period.phase = 'pick_ringer'
  return { roundRecord, periodFinished: false }
}

export function simulateBrawlRound(
  game: GameState,
  state: MutationBrawlState,
  now: number,
): { ok: true; roundRecord: BrawlRoundRecord; periodFinished: boolean; rewards?: ReturnType<typeof awardSeasonDiffRewards> } | { ok: false; error: string } {
  const period = state.activePeriod
  if (!period || period.phase !== 'prep') return { ok: false, error: '当前不在可开赛的整备阶段' }
  const { engine, opponent, modifiers, brawlMeta, matchSeed } = createRoundMatchEngine(game, period)
  const finalState = engine.simulate()
  const record = createMatchRecord(
    { season: game.season, lineup: period.lineup ?? autoFillLineup(period.squad, '4-4-2') },
    finalState,
    {
      isLeague: false,
      mode: 'cup',
      cupId: BRAWL_LIVE_CUP_ID,
      round: period.round,
      opponentId: opponent.id,
      opponentName: opponent.name,
      seed: matchSeed,
      homeAway: 'home',
      durationSeconds: BRAWL_MATCH_DURATION,
    },
  )
  const settled = settleBrawlRoundWithRecord(game, state, record, opponent, modifiers, brawlMeta, now)
  return { ok: true, ...settled }
}

export function startBrawlLiveMatch(
  game: GameState,
  state: MutationBrawlState,
  now = Date.now(),
): { ok: true; matchState: MatchState } | { ok: false; error: string } {
  const period = state.activePeriod
  if (!period || period.phase !== 'prep') return { ok: false, error: '当前不在可开赛的整备阶段' }
  if (game.activeMatch) return { ok: false, error: '当前已有进行中的比赛，请先完成或返回' }
  const { engine, opponent, matchSeed, environment, playerLineup } = createRoundMatchEngine(game, period)
  period.phase = 'live'
  const serialized = engine.serialize()
  game.activeMatch = {
    engineState: serialized,
    instructions: [],
    lineup: structuredClone(playerLineup),
    startedAt: now,
    coachPausesLeft: 2,
    context: {
      mode: 'cup',
      cupId: BRAWL_LIVE_CUP_ID,
      isLeague: false,
      knockout: false,
      round: period.round,
      opponentId: opponent.id,
      opponentName: opponent.name,
      seed: matchSeed,
      homeAway: 'home',
      durationSeconds: BRAWL_MATCH_DURATION,
      environment,
    },
  }
  return { ok: true, matchState: serialized }
}

export function settleCompletedBrawlLiveMatch(
  game: GameState,
  record: MatchRecord,
  now: number,
): boolean {
  const state = game.seasonEvents?.mutationBrawl
  const period = state?.activePeriod
  if (!state || !period || period.phase !== 'live') return false
  const oppId = period.opponentSchedule[period.round]
  const opponent = period.aiTeams.find((t) => t.id === oppId)
  if (!opponent) return false
  const modifiers = period.scheduleModifiers[period.round] ?? []
  const matchSeed = splitSeed(period.seed, `match-r${period.round}`)
  const cfg = buildBrawlMatchConfig(modifiers, matchSeed, BRAWL_MATCH_DURATION)
  settleBrawlRoundWithRecord(game, state, record, opponent, modifiers, cfg.brawlMeta, now)
  return true
}

export function abandonBrawlPeriod(
  state: MutationBrawlState,
  now: number,
): { ok: true } | { ok: false; error: string } {
  const period = state.activePeriod
  if (!period || period.phase === 'finished' || period.abandoned) {
    return { ok: false, error: '当前没有可放弃的进行中乱斗期次' }
  }
  if (period.phase === 'live') return { ok: false, error: '请先结束正在进行的实时比赛' }
  const rank = period.standings.findIndex((r) => r.isPlayer) + 1
  period.abandoned = true
  period.phase = 'finished'
  period.completedAt = now
  state.periodSummaries.push({
    periodIndex: period.periodIndex,
    archetype: period.chosenArchetype,
    totalScore: period.totalScore,
    rank: rank > 0 ? rank : 8,
    abandoned: true,
    completedAt: now,
  })
  return { ok: true }
}

export function claimBrawlBookReward(
  game: GameState,
  state: MutationBrawlState,
  bookId?: SkillBookId,
): { ok: true; bookId?: SkillBookId; shopPointsFallback?: number } | { ok: false; error: string } {
  if (!state.bookUnlocked) {
    return { ok: false, error: '尚未达到彩书解锁条件（需单期 A/S 档，或本季累计 2 期 B 档及以上）' }
  }
  if (state.bookClaimed) {
    return { ok: false, error: '本赛季绿茵变异大乱斗彩书奖励已领取' }
  }
  ensureLegendBooks(game)
  const unowned = BRAWL_REWARD_BOOKS.filter((id) => !hasLegendBook(game, id, 'rainbow'))
  if (unowned.length === 0) {
    ensureShop(game)
    game.shop!.points += BRAWL_DUPLICATE_BOOKS_SHOP_POINTS
    state.bookClaimed = true
    state.shopFallbackClaimed = true
    return { ok: true, shopPointsFallback: BRAWL_DUPLICATE_BOOKS_SHOP_POINTS }
  }
  const chosen = bookId ?? unowned[0]!
  if (!BRAWL_REWARD_BOOKS.includes(chosen)) {
    return { ok: false, error: '所选彩书不在本期绿茵变异大乱斗书单内' }
  }
  if (!unowned.includes(chosen)) {
    return { ok: false, error: '你已拥有该彩书，请选择另一本未拥有的彩书' }
  }
  addLegendBook(game, chosen, 'rainbow')
  state.bookClaimed = true
  state.bookChosen = chosen
  return { ok: true, bookId: chosen }
}

/** 服务端下发客户端前的防剧透裁剪：保留同类型结构，仅暴露已到达轮次的词条，隐藏未来轮次词条。 */
export function sanitizeMutationBrawlState(state: MutationBrawlState): MutationBrawlState {
  const period = state.activePeriod
  if (!period) return state
  const maxVisibleRound = period.phase === 'pick_archetype' ? 1 : period.round
  const visibleMods: Record<number, MutationModifierId[]> = {}
  for (let r = 1; r <= maxVisibleRound; r += 1) {
    if (period.scheduleModifiers[r]) visibleMods[r] = [...period.scheduleModifiers[r]!]
  }
  return {
    ...state,
    activePeriod: {
      ...period,
      scheduleModifiers: visibleMods,
    },
  }
}

/** 对外脱敏视图：只暴露已到达轮次的词条，绝不剧透后续轮次隐藏词条与 AI 完整底表。 */
export function publicMutationBrawlView(state: MutationBrawlState | undefined) {
  if (!state) return null
  const period = state.activePeriod
  if (!period) {
    return { ...state, activePeriod: null }
  }
  const revealedModifiers: Record<number, MutationModifierId[]> = {}
  const maxVisibleRound = period.phase === 'pick_archetype' ? 1 : period.round
  for (let r = 1; r <= maxVisibleRound; r += 1) {
    if (period.scheduleModifiers[r]) revealedModifiers[r] = [...period.scheduleModifiers[r]!]
  }
  const currentOppId = period.opponentSchedule[period.round]
  const currentOpp = period.aiTeams.find((t) => t.id === currentOppId)
  return {
    ...state,
    activePeriod: {
      periodIndex: period.periodIndex,
      phase: period.phase,
      round: period.round,
      revealedModifiers,
      currentModifiers: (revealedModifiers[period.round] ?? []).map((id) => BRAWL_MODIFIERS[id]),
      currentOpponent: currentOpp ? {
        id: currentOpp.id,
        name: currentOpp.name,
        archetype: currentOpp.archetype,
        archetypeName: BRAWL_ARCHETYPES[currentOpp.archetype].name,
        formationId: currentOpp.lineup.formationId,
        styleId: currentOpp.lineup.tacticalStyle,
      } : null,
      archetypeChoices: period.archetypeChoices,
      chosenArchetype: period.chosenArchetype ?? null,
      squad: period.squad,
      lineup: period.lineup ?? null,
      ringerChoices: period.ringerChoices ?? null,
      standings: period.standings,
      roundHistory: period.roundHistory,
      totalScore: period.totalScore,
      grade: period.grade ?? null,
      abandoned: period.abandoned ?? false,
      completedAt: period.completedAt ?? null,
    },
  }
}
