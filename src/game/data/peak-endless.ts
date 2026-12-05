/**
 * 巅峰之路 · 无尽之路（101 关起）的关卡规则。
 *
 * 设计见 docs/s4-peak-endless-road-design.md。要点：
 * 1. 第 100 关首通后解锁，101 关起不再有固定上限；
 * 2. 关卡完全由「关卡号 + 固定版本种子」确定性生成，客户端/服务端/离线算出的对手一致，
 *    不依赖 pve-snapshots 冻结内容，因此不需要为每一关预生成资源；
 * 3. 难度按设计文档的分段曲线推进到现有高强度校准上限 1940 首发 CA 后封顶，
 *    之后靠技能颜色与战术主题推进；
 * 4. 技能从全金逐步升级到全彩，名额按章节线性放开；
 * 5. 同一关永远得到同一支球队（含阵型、战术、技能、技能颜色），重试不会换对手。
 */
import type { AITeam, Position, SkillId, SkillTier } from '../types.ts'
import { POSITION_BASIC_SKILLS, canLearnSkill, skillCategory } from './skills.ts'
import { HIGH_LEGEND_SKILLS } from '../legend.ts'
import { buildHistoricTeam, generatedTeamDefinition, generatedTeamSpec } from '../generated-team.ts'
import { alignHighCaTeam, alignPveStrength, startingCa } from '../pve-strength.ts'
import { derivedRng, splitSeed } from '../rng.ts'
import type { LegendTeamDef } from './legend-teams.ts'
import { PEAK_ENDLESS_CHAPTER_SIZE, PEAK_ENDLESS_FIRST_STAGE, peakEndlessChapter, peakStageTargetCa } from './peak-config.ts'
import { adaptationSkillForSurface, peakStageEnvironment } from '../match/environment.ts'
import { peakCoachBonus } from './peak-coach.ts'
import type { ElevenFormationId, Tactics } from '../types.ts'

export type EndlessPeakStageDef = {
  stage: number
  targetCa: number
  actualCa: number
  kind: 'endless'
  team: LegendTeamDef
}

/** 无尽之路的规则版本；改动生成规则时递增，已经开赛的比赛沿用开赛快照。 */
export const PEAK_ENDLESS_VERSION = 1
export const PEAK_ENDLESS_SEED = 0x5eed2e11

/** 目标首发平均 CA：统一走 peak-config 的曲线（101 起逐关递增，221 起封顶 1940）。 */
export { PEAK_ENDLESS_CA_CAP, PEAK_ENDLESS_CHAPTER_SIZE, PEAK_ENDLESS_FIRST_STAGE, peakStageTargetCa } from './peak-config.ts'

/** 章末挑战：每章第 10 关（110、120、130……）。 */
export function isEndlessChapterFinal(stage: number): boolean {
  const value = Math.round(stage)
  return value >= PEAK_ENDLESS_FIRST_STAGE && (value - PEAK_ENDLESS_FIRST_STAGE + 1) % PEAK_ENDLESS_CHAPTER_SIZE === 0
}

type ChapterTheme = {
  name: string
  nameEn: string
  formationId: ElevenFormationId
  tactics: Tactics
  note: string
}

/** 同主题循环时的罗马数字后缀。 */
const CYCLE_NUMERALS = ['', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'] as const

/** 章末挑战的战术主题；按章号循环，保证同一关永远同一主题。 */
const CHAPTER_THEMES: readonly ChapterTheme[] = [
  {
    name: '北岸竞技',
    nameEn: 'Northshore Athletic',
    formationId: '4-4-2',
    tactics: { attack: 'balanced', passing: 'mixed', tempo: 'fast', line: 'high', press: 'high' },
    note: '4-4-2 高压：边前卫压出球，双前锋抢二点。',
  },
  {
    name: '白塔联',
    nameEn: 'White Tower United',
    formationId: '5-3-2',
    tactics: { attack: 'balanced', passing: 'short', tempo: 'slow', line: 'low', press: 'low' },
    note: '5-3-2 低位：强中卫护禁区，断球后找速度前锋。',
  },
  {
    name: '长弓城',
    nameEn: 'Longbow City',
    formationId: '4-3-3',
    tactics: { attack: 'wing', passing: 'direct', tempo: 'fast', line: 'mid', press: 'mid' },
    note: '4-3-3 边路强攻：双边锋供球，中锋主攻头球。',
  },
  {
    name: '银翼足球会',
    nameEn: 'Silverwing FC',
    formationId: '4-2-3-1',
    tactics: { attack: 'middle', passing: 'short', tempo: 'normal', line: 'mid', press: 'mid' },
    note: '4-2-3-1 短传：前腰与内切边锋在肋部配合。',
  },
  {
    name: '黑潮竞技',
    nameEn: 'Black Tide Athletic',
    formationId: '3-5-2',
    tactics: { attack: 'wing', passing: 'mixed', tempo: 'fast', line: 'high', press: 'high' },
    note: '3-5-2 快节奏：翼卫拉宽，双前锋一高一快。',
  },
]

/** 第 N 章的章末对手；章号从 0 起循环使用主题表。 */
export function endlessChapterTheme(stage: number): ChapterTheme {
  const chapter = peakEndlessChapter(stage)
  return CHAPTER_THEMES[(chapter - 1) % CHAPTER_THEMES.length]
}

/** 技能颜色占比：101–110 全金，之后按设计节点线性升到 220 关全彩。 */
const RAINBOW_ANCHORS: readonly (readonly [stage: number, share: number])[] = [
  [110, 0],
  [125, 0.2],
  [150, 0.4],
  [180, 0.65],
  [220, 1],
]

export function peakEndlessRainbowShare(stage: number): number {
  const value = Math.round(stage)
  if (value <= RAINBOW_ANCHORS[0][0]) return 0
  if (value >= RAINBOW_ANCHORS[RAINBOW_ANCHORS.length - 1][0]) return 1
  for (let index = 1; index < RAINBOW_ANCHORS.length; index++) {
    const [toStage, toShare] = RAINBOW_ANCHORS[index]
    if (value > toStage) continue
    const [fromStage, fromShare] = RAINBOW_ANCHORS[index - 1]
    return fromShare + (toShare - fromShare) * ((value - fromStage) / (toStage - fromStage))
  }
  return 1
}

/** 每名球员的技能名额：101–110 一主、111–125 一主一辅、126 起两主一辅后固定。 */
export function peakEndlessSkillSlots(stage: number): { main: number; auxiliary: number } {
  const value = Math.round(stage)
  if (value <= 110) return { main: 1, auxiliary: 0 }
  if (value <= 125) return { main: 1, auxiliary: 1 }
  return { main: 2, auxiliary: 1 }
}

/** 生成队的档位随关卡提升，影响基础战术画像与教练属性；技能由本模块显式重排。 */
function tierForStage(stage: number): LegendTeamDef['tier'] {
  if (stage >= 180) return 'SSS'
  if (stage >= 150) return 'SS'
  if (stage >= 120) return 'S+'
  return 'S'
}

function positionOf(player: AITeam['players'][number]): Position {
  const rows: Position[] = ['GK', 'CB', 'W', 'CM', 'ST']
  return rows.reduce((best, item) => (player.positions[item] > player.positions[best] ? item : best), 'CB' as Position)
}

/** 从候选池里按种子稳定地挑 n 个指定类别、还没会的技能；池子不够时返回已挑到的部分。 */
function pickSkills(
  rng: () => number,
  pool: readonly SkillId[],
  count: number,
  current: SkillId[],
  category: 'main' | 'auxiliary',
): SkillId[] {
  const candidates = pool.filter((id) => skillCategory(id) === category)
  const picked: SkillId[] = []
  if (!candidates.length || count <= 0) return picked
  const start = Math.floor(rng() * candidates.length)
  for (let offset = 0; offset < candidates.length && picked.length < count; offset++) {
    const id = candidates[(start + offset) % candidates.length]
    if (!canLearnSkill([...current, ...picked], id)) continue
    picked.push(id)
  }
  return picked
}

/** 全位置的备用辅助技能：某位置没有足够辅助技能时用它补齐名额。 */
const GENERIC_AUXILIARY_SKILLS: readonly SkillId[] = [
  'lg_marathon',
  'lg_wing_engine',
  'lg_off_ball_economy',
  'lg_defensive_economy',
  'lg_iron_constitution',
]

/**
 * 按无尽规则重排整队技能与技能颜色：
 * 保留每名球员的招牌技能作为第一主技能，再按章节名额补主技能/辅助技能，
 * 最后按关卡的颜色占比把一部分技能升为彩色（其余保持金色）。
 */
function applyEndlessSkills(team: AITeam, stage: number): void {
  const slots = peakEndlessSkillSlots(stage)
  // 场地适应（§4.3）：泥地关 **8 首发 + 4 替补** 携带泥泞适应；沙地/积雪关先安排 4 首发 + 2 替补。
  // 首发和替补分开抽，避免出现「11 首发 1 替补」这种偏离配比的分布。
  const surface = peakStageEnvironment(stage).surface
  const adaptSkill = adaptationSkillForSurface(surface)
  const adaptQuota = surface === 'mud' ? { starters: 8, bench: 4 } : adaptSkill ? { starters: 4, bench: 2 } : { starters: 0, bench: 0 }
  const hashOf = (player: AITeam['players'][number], salt: string) =>
    splitSeed(PEAK_ENDLESS_SEED, `peak-endless-adapt-${salt}-v${PEAK_ENDLESS_VERSION}-${stage}-${player.id}`)
  const starters = team.players.slice(0, 11)
  const bench = team.players.slice(11)
  const adaptTargets = new Set<string>([
    ...[...starters].sort((a, b) => hashOf(a, 'starter') - hashOf(b, 'starter')).slice(0, adaptQuota.starters),
    ...[...bench].sort((a, b) => hashOf(a, 'bench') - hashOf(b, 'bench')).slice(0, adaptQuota.bench),
  ].map((player) => player.id))
  for (const player of team.players) {
    const gk = player.positions.GK > 0
    const pos = positionOf(player)
    const rng = derivedRng(splitSeed(PEAK_ENDLESS_SEED, `peak-endless-skill-v${PEAK_ENDLESS_VERSION}-${stage}-${player.id}`))
    const roll = () => rng.float()
    const mainPool = [...HIGH_LEGEND_SKILLS[pos], ...POSITION_BASIC_SKILLS[pos]]
    const auxPool = [...HIGH_LEGEND_SKILLS[pos], ...POSITION_BASIC_SKILLS[pos], ...GENERIC_AUXILIARY_SKILLS]
    const skills: SkillId[] = []
    const signature = player.signatureSkill ?? player.skills[0]
    if (signature && canLearnSkill(skills, signature)) skills.push(signature)
    // 招牌技能可能本身是辅助技能（例如恢复类），主技能名额按实际类别补足。
    for (const id of pickSkills(roll, mainPool, slots.main, skills, 'main')) skills.push(id)
    for (const id of pickSkills(roll, auxPool, slots.auxiliary, skills, 'auxiliary')) skills.push(id)
    // 场地适应占一个辅助技能位；辅助位已满时不再硬塞。
    if (adaptSkill && adaptTargets.has(player.id) && !skills.includes(adaptSkill) && canLearnSkill(skills, adaptSkill)) {
      skills.push(adaptSkill)
    }
    player.skills = skills
    player.signatureSkill = skills[0]
    player.baseSkills = [...skills]
    player.skillTiers = Object.fromEntries(skills.map((id) => [id, 'gold' as SkillTier]))
    player.baseSkillTiers = { ...player.skillTiers }
  }

  // 颜色升级：按 (球员, 技能) 的稳定散列排序取前 N 个，保证同一关结果固定且分布均匀。
  const share = peakEndlessRainbowShare(stage)
  if (share <= 0) return
  const entries: { player: AITeam['players'][number]; index: number; key: number }[] = []
  for (const player of team.players) {
    player.skills.forEach((_, index) => {
      const key = splitSeed(PEAK_ENDLESS_SEED, `peak-endless-tier-v${PEAK_ENDLESS_VERSION}-${stage}-${player.id}-${index}`)
      entries.push({ player, index, key })
    })
  }
  entries.sort((a, b) => a.key - b.key)
  const rainbow = Math.round(share * entries.length)
  for (let index = 0; index < rainbow && index < entries.length; index++) {
    const entry = entries[index]
    const id = entry.player.skills[entry.index]
    entry.player.skillTiers = { ...entry.player.skillTiers, [id]: 'rainbow' as SkillTier }
    entry.player.baseSkillTiers = { ...entry.player.skillTiers }
  }
}

type EndlessStage = {
  def: LegendTeamDef
  team: AITeam
  actualCa: number
}

const cache = new Map<number, EndlessStage>()
/** 生成开销不小（整队属性校准），只缓存最近若干关，避免长时间挂机后内存膨胀。 */
const CACHE_LIMIT = 48

function buildEndlessStage(stage: number): EndlessStage {
  const value = Math.round(stage)
  if (value < PEAK_ENDLESS_FIRST_STAGE) throw new Error(`无尽之路从第 ${PEAK_ENDLESS_FIRST_STAGE} 关开始`)
  const targetCa = peakStageTargetCa(value)
  const seed = splitSeed(PEAK_ENDLESS_SEED, `peak-endless-v${PEAK_ENDLESS_VERSION}-${value}`)
  // 章节主题只在章末生效；普通关沿用生成队的随机画像，保证一关一个样。
  const boss = isEndlessChapterFinal(value) ? endlessChapterTheme(value) : undefined
  const spec = generatedTeamSpec(seed, targetCa, `peak-${value}`, value - 1)
  // 阵型决定球员的位置模板，必须在生成名单之前替换，否则会出现「阵型缺少可用球员」。
  if (boss) {
    spec.formationId = boss.formationId
    spec.tactics = { ...boss.tactics }
  }
  let def = generatedTeamDefinition(spec)
  if (boss) {
    // 同主题每 5 章循环一次，用罗马数字后缀区分（北岸竞技、北岸竞技 II……）。
    const cycle = Math.floor((peakEndlessChapter(value) - 1) / CHAPTER_THEMES.length)
    const suffix = cycle > 0 ? ` ${CYCLE_NUMERALS[cycle] ?? String(cycle + 1)}` : ''
    def = { ...def, club: `${boss.name}${suffix}`, clubEn: `${boss.nameEn}${suffix}`, note: boss.note }
  }
  // 不改 def.season：它决定球员世代的 era/身高生成，会在 buildHistoricTeam 里影响属性画像。
  def = { ...def, tier: tierForStage(value), targetCa, note: `无尽之路 第 ${peakEndlessChapter(value)} 章 · ${def.note}` }
  const raw = buildHistoricTeam(def)
  // 1500 以内沿用普通 PvE 校准；更高沿用传奇杯的高强度校准（上限 1940）。
  const team = targetCa > 1500 ? alignHighCaTeam(raw, targetCa) : alignPveStrength(raw, targetCa)
  applyEndlessSkills(team, value)
  // 221 关起：对手教练给每名在场球员加属性点（不影响存档属性与 CA）。
  const coachBonus = peakCoachBonus(value)
  if (coachBonus) team.coachBonus = coachBonus
  return { def, team, actualCa: startingCa(team) }
}

/** 读取（必要时生成）无尽关卡；返回的对象只读，调用方需要修改时自行 clone。 */
export function endlessPeakStage(stage: number): EndlessStage {
  const value = Math.round(stage)
  const cached = cache.get(value)
  if (cached) return cached
  const built = buildEndlessStage(value)
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  cache.set(value, built)
  return built
}

/** 供预览/Agent 使用的关卡定义（不暴露可变的球队实例）。 */
export function endlessPeakStageDef(stage: number): EndlessPeakStageDef {
  const { def, actualCa } = endlessPeakStage(stage)
  return { stage: Math.round(stage), targetCa: def.targetCa ?? peakStageTargetCa(stage), actualCa, kind: 'endless', team: structuredClone(def) }
}

/** 供比赛使用：返回一份可安全修改的球队副本。 */
export function buildEndlessPeakTeam(stage: number): AITeam {
  return structuredClone(endlessPeakStage(stage).team)
}

/** 测试与调平用：清空生成缓存。 */
export function clearEndlessPeakCache(): void {
  cache.clear()
}
