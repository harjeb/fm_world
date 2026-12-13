import type { AITeam, AttrKey, DetailedPosition, FormationId, MatchMentality, MatchRecord, MatchMode, Player, Position, PositionLine, SkillId, Tactics, TraitId, TrainingLogEntry } from '../game/types.ts'
import { POSITION_LINE_OF } from '../game/pitch-zones.ts'
import { deriveAITacticalProfile } from '../game/ai-tactics.ts'
import { ATTR_META } from '../game/data/attributes.ts'
import { SEASON_CUP_NAMES, type SeasonCupId } from '../game/season-cups.ts'
import { ALL_ATTRIBUTES } from '../game/types.ts'
import { SKILLS } from '../game/data/skills.ts'
import { traitNameOf } from '../game/data/star-traits.ts'
import { caOf } from '../game/ca.ts'
import { authoredGain, displayAttr, displayCA, displayGain, displayPA, isMainAttr } from '../game/rating.ts'
import { personalHiddenCeiling } from '../game/hidden-ceilings.ts'
import { formatGains } from '../game/training.ts'
import { STYLES_REV3, inferStyleForInstructions, type StyleId, type TacticalInstructionsV2 } from '../game/pes/tactics.ts'
import { EXTRA_TIME_DISPLAY_SECONDS } from '../game/match/time.ts'
import { matchPlanLabel, matchPlanPhaseName, type MatchPlanId } from '../game/pes/match-plan.ts'
import type { MatchEnvironment } from '../game/match/environment.ts'
import { officialEnvironmentHint, officialEnvironmentSummary, officialWindFromText, officialWindTowardText } from '../game/match/official-environment.ts'
import { WIND_DIRECTIONS } from '../game/penalty/environment.ts'

export function esc(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/** PvE 比赛的模式标签；旧战报没有 mode 时按友谊赛显示。 */
export function pveModeLabel(mode?: MatchMode, stage?: number): string {
  if (mode === 'legend') return '传奇挑战'
  if (mode === 'cup') return '杯赛'
  if (mode === 'peak') return `巅峰之路 · 第 ${stage ?? '?'} 关`
  return '友谊赛'
}

/** 只识别正式赛季杯赛，排除旧挑战杯和轮抽活动。 */
export function matchSeasonCupId(record: Pick<MatchRecord, 'isLeague' | 'mode' | 'cupId'>): SeasonCupId | undefined {
  if (record.isLeague || record.mode !== 'cup' || !record.cupId?.startsWith('season-')) return
  const id = record.cupId.slice('season-'.length) as SeasonCupId
  return Object.hasOwn(SEASON_CUP_NAMES, id) ? id : undefined
}

export function matchModeLabel(record: Pick<MatchRecord, 'isLeague' | 'round' | 'mode' | 'stage' | 'cupId'>): string {
  if (record.isLeague) return `联赛第 ${record.round} 轮`
  if (record.cupId === 'season-event-classic-national') return '经典国家队杯'
  if (record.cupId === 'tour-expedition') return '王朝远征 · 正式'
  if (record.cupId === 'tour-free') return '王朝远征 · 自由'
  if (record.cupId === 'tour-superLeague') return '传奇超级联赛'
  if (record.cupId === 'tour-sparring') return '超联演练'
  const cupId = matchSeasonCupId(record)
  return cupId ? SEASON_CUP_NAMES[cupId] : pveModeLabel(record.mode, record.stage)
}

export function formatAchievementValue(value: number, unit: string, lowerBound = false): string {
  const prefix = lowerBound ? '≥ ' : ''
  if (unit === '分×10') return `${prefix}${(value / 10).toFixed(1)} 分`
  if (unit === '%') return `${prefix}${value.toLocaleString()}%`
  return `${prefix}${value.toLocaleString()}${unit ? ` ${unit}` : ''}`
}

export function pct(value: number, digits = 0): string {
  return `${(value * 100).toFixed(digits)}%`
}

export function attrLabel(key: AttrKey): string {
  return ATTR_META[key].label
}

const attrLabels = ALL_ATTRIBUTES.map((key) => [ATTR_META[key].label, key] as const).sort((a, b) => b[0].length - a[0].length)
const attrHintPattern = new RegExp(`(${attrLabels.map(([label]) => label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\s*\\+(\\d+(?:\\.\\d+)?)`, 'g')

export function displayEventHint(hint: string, gk: boolean, scale = 1): string {
  return hint.replace(attrHintPattern, (_match, label: string, value: string) => {
    const key = attrLabels.find(([text]) => text === label)![1]
    return `${label} +${displayGain(key, authoredGain(key, Number(value) * scale, gk), gk)}`
  }).replace(/疲劳\s*([+-])(\d+(?:\.\d+)?)/g, (_match, sign: string, value: string) => `训练体力 ${sign === '+' ? '-' : '+'}${value}`)
}

export function trainingLogText(entry: TrainingLogEntry, gk: boolean): string {
  let text = entry.text.replace('所有属性最高为 100', '主属性最高为 1500')
  if (entry.gains) {
    text = text.replace('部分属性已达 100 上限', '部分属性已达各自上限')
    const summary = formatGains(entry.gains, gk)
    text = text.replace(/（[^（）]*\+\d+(?:\.\d+)?[^（）]*）$/, summary ? `（${summary}）` : '')
  }
  return text
}

/** 球场上和其他窄位置只放姓：拉斐尔·塞拉 → 塞拉。中日韩名字没有间隔号，原样显示。 */
/** 竞拍倒计时：分:秒。到点后等服务器结算。 */
export function countdownText(ms: number): string {
  if (ms <= 0) return '结算中'
  const seconds = Math.ceil(ms / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

/** 比赛开赛时间（北京时间）：11/14 20:00。 */
export function kickoffTimeLabel(at: number): string {
  return new Date(at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
}

/** 杯赛轮次名称：升级杯资格赛/小组赛/附加赛、精英升级附加赛双回合，及常规杯赛小组赛/两回合/预选赛/淘汰赛。 */
export function cupRoundLabel(round: number, total: number, prelim: boolean, stage?: 'group' | 'knockout', leg?: 1 | 2, cupId?: string): string {
  if (cupId === 'd1-promotion') {
    return leg === 2 || round >= 2 ? '次回合' : '首回合'
  }
  if (cupId === 'promotion') {
    if (round === 1) return '资格赛'
    if (stage === 'group') return `小组赛第 ${Math.max(1, round - 1)} 轮`
    return '小组第二附加赛'
  }
  if (stage === 'group') return `小组赛第 ${round} 轮`
  if (leg === 1 || leg === 2) {
    const after = total - (leg === 1 ? round + 1 : round)
    const tieName = after <= 1 ? '半决赛' : after <= 3 ? '四分之一决赛' : `${2 ** (Math.floor(after / 2) + 2)} 强`
    return `${tieName} · ${leg === 1 ? '首回合' : '次回合'}`
  }
  if (round === 1 && prelim) return '预选赛'
  const remaining = total - round
  if (remaining <= 0) return '决赛'
  if (remaining === 1) return '半决赛'
  if (remaining === 2) return '四分之一决赛'
  return `${2 ** (remaining + 1)} 强`
}

/** 已公布赛季杯轮次，升级杯可能直接从小组赛开打。 */
export function seasonCupRoundLabel(cup: import('../game/season-cups.ts').SeasonCup, round: Pick<import('../game/season-cups.ts').SeasonCupRound, 'round' | 'stage' | 'leg'>): string {
  if (cup.id === 'd1-promotion') {
    return round.leg === 2 || round.round >= 2 ? '次回合' : '首回合'
  }
  if (cup.id === 'promotion') {
    const hasQualifier = cup.rounds[0]?.stage !== 'group'
    if (round.stage === 'group') return `小组赛第 ${round.round - (hasQualifier ? 1 : 0)} 轮`
    return round.round === 1 && hasQualifier ? '资格赛' : '升级附加赛'
  }
  return cupRoundLabel(round.round, cup.dates.length, !cup.groups?.length && !!cup.rounds[0]?.byes.length, round.stage, round.leg)
}

export function shortName(name: string): string {
  return name.split('·').pop() || name
}

export function skillName(id: SkillId): string {
  return SKILLS[id]?.name ?? id
}

export function traitName(id: TraitId): string {
  return traitNameOf(id)
}

export function positionLabel(pos: Position): string {
  return { GK: '门将', CB: '中卫', W: '边路', CM: '中场', ST: '前锋' }[pos]
}

export function positionClass(pos: Position): string {
  return `pos-${pos.toLowerCase()}`
}

export function positionLineClass(line: PositionLine): string {
  return `pos-line-${line.toLowerCase()}`
}

export function pitchPositionClass(pos: DetailedPosition): string {
  return positionLineClass(POSITION_LINE_OF[pos])
}

export function playerCA(player: Pick<Player, 'attrs' | 'positions'>): number {
  return displayCA(caOf(player.attrs, player.positions.GK > 0))
}

export function playerPA(player: Player): number {
  return displayPA(player.pa)
}

export function attrValue(player: Player, key: AttrKey): number {
  return displayAttr(key, player.attrs[key], player.positions.GK > 0)
}

export function attrCeiling(player: Player, key: AttrKey): number {
  const gk = player.positions.GK > 0
  const value = isMainAttr(key, gk) ? player.ceilings[key] : personalHiddenCeiling(player, key)
  return displayAttr(key, value, gk)
}

export function isVisibleAttr(player: Player, key: AttrKey): boolean {
  return isMainAttr(key, player.positions.GK > 0)
}

export function caDelta(a: Player, b: Player): string {
  const diff = playerCA(b) - playerCA(a)
  return `${diff >= 0 ? '+' : ''}${diff.toFixed(1)}`
}

export function tacticText(tactics: Tactics): string {
  const attack = { middle: '中路', wing: '边路', balanced: '均衡' }[tactics.attack]
  const passing = { short: '短传', mixed: '混合', direct: '直传' }[tactics.passing]
  const tempo = { slow: '稳健', normal: '正常', fast: '快速' }[tactics.tempo]
  const line = { low: '低', mid: '中', high: '高' }[tactics.line]
  const press = { low: '低', mid: '中', high: '高' }[tactics.press]
  return `${attack} / ${passing} / ${tempo} / 防线${line} / 压迫${press}`
}

/** 阵容战术风格简标（预设面板等处展示）。 */
export function lineupStyleLabel(source: {
  tacticalStyle?: StyleId
  tacticalInstructions?: TacticalInstructionsV2
  matchPlan?: MatchPlanId
  matchPlanRules?: { enabled: boolean }[]
}): string {
  const baseLabel = !source.tacticalInstructions
    ? '基础战术'
    : (() => {
        const info = inferStyleForInstructions(source.tacticalInstructions, source.tacticalStyle)
        return `${STYLES_REV3[info.styleId].name}${info.adjusted ? '·已调整' : ''}`
      })()
  const customCount = (source.matchPlanRules ?? []).filter((r) => r.enabled).length
  if (customCount > 0) return `${baseLabel} · FM规则(${customCount})`
  if (source.matchPlan && source.matchPlan !== 'standard') {
    return `${baseLabel} · 计划:${matchPlanLabel(source.matchPlan)}`
  }
  return baseLabel
}

/** 赛中教练面板显示的当前战术摘要（兼容新十二项指令、自定义 FM 比赛计划、官方计划与旧五项）。 */
export function teamTacticSummary(team: {
  formationId?: FormationId
  tactics: Tactics
  tacticalStyle?: StyleId
  matchPlan?: MatchPlanId
  activePlanPhase?: string
  activeRuleName?: string
  matchPlanRules?: { enabled: boolean }[]
  baseInstructions?: TacticalInstructionsV2
  instructions?: TacticalInstructionsV2
}): string {
  const hasCustom = !!(team.matchPlanRules?.some((r) => r.enabled))
  const planPart = hasCustom
    ? ` · FM预案:${team.activeRuleName ?? '主战术'}${team.formationId ? `(${team.formationId})` : ''}`
    : team.matchPlan && team.matchPlan !== 'standard'
      ? (() => {
          const phase = matchPlanPhaseName(team.activePlanPhase)
          return ` · 计划:${matchPlanLabel(team.matchPlan)}${phase ? `(${phase})` : ''}`
        })()
      : ''
  if (!team.instructions) return `${tacticText(team.tactics)}${planPart}`
  const base = hasCustom && team.activeRuleName ? team.instructions : (team.baseInstructions ?? team.instructions)
  const info = inferStyleForInstructions(base, hasCustom && team.activeRuleName ? undefined : team.tacticalStyle)
  const styleLabel = `${STYLES_REV3[info.styleId].name}${info.adjusted ? '·已调整' : ''}`
  return `${styleLabel}${planPart}（${tacticText(team.tactics)}）`
}

/** 赛中场上球员栏顶部显示的紧凑阵型+战术风格+临场心态摘要。 */
export function teamStatusTacticBadge(team: {
  formationId: FormationId
  tactics: Tactics
  mentality?: MatchMentality
  tacticalStyle?: StyleId
  activeRuleName?: string
  baseInstructions?: TacticalInstructionsV2
  instructions?: TacticalInstructionsV2
}): string {
  const stylePart = team.instructions
    ? STYLES_REV3[inferStyleForInstructions(team.activeRuleName ? team.instructions : (team.baseInstructions ?? team.instructions), team.activeRuleName ? undefined : team.tacticalStyle).styleId].name
    : tacticText(team.tactics)
  const mentalityPart =
    team.mentality === 'attack'
      ? ' · 全体进攻'
      : team.mentality === 'defend'
        ? ' · 全体防守'
        : ''
  const rulePart = team.activeRuleName ? ` · [${team.activeRuleName}]` : ''
  return `${team.formationId} · ${stylePart}${mentalityPart}${rulePart}`
}

/** 挑战/世界列表里展示 AI 球队的战术风格与五项倾向（兼容冻结 PvE 球队实时推导与跨赛区实时摘要）。 */
export function aiTeamTacticLabel(
  team: Pick<AITeam, 'formationId' | 'tactics' | 'players' | 'style' | 'strength' | 'tier'> & {
    lineup?: AITeam['lineup']
    tacticalStyle?: StyleId
  },
): string {
  if (team.lineup?.tacticalInstructions) {
    const info = inferStyleForInstructions(team.lineup.tacticalInstructions, team.lineup.tacticalStyle)
    return `${STYLES_REV3[info.styleId].name}（${tacticText(team.lineup.tactics)}）`
  }
  if (team.lineup && team.players.length > 0) {
    const profile = deriveAITacticalProfile({
      players: team.players,
      lineup: team.lineup,
      clubStyle: team.style,
      seedTactics: team.tactics,
      strength: team.strength,
      tier: team.tier,
    })
    return `${STYLES_REV3[profile.tacticalStyle].name}（${tacticText(profile.tactics)}）`
  }
  if (team.tacticalStyle && STYLES_REV3[team.tacticalStyle]) {
    return `${STYLES_REV3[team.tacticalStyle].name}（${tacticText(team.tactics)}）`
  }
  return tacticText(team.tactics)
}

export function clockText(seconds: number): string {
  const clamped = Math.max(0, Math.min(EXTRA_TIME_DISPLAY_SECONDS, seconds))
  const minute = Math.floor(clamped / 60)
  const second = Math.floor(clamped % 60)
  return `${minute}:${String(second).padStart(2, '0')}`
}

export function gainText(gains: Partial<Record<AttrKey, number>> | undefined, gk = false): string {
  if (!gains) return ''
  return (Object.entries(gains) as [AttrKey, number][])
    .filter(([, value]) => value > 0.01)
    .map(([key, value]) => `${attrLabel(key)} +${displayGain(key, value, gk).toFixed(1)}`)
    .join(' · ')
}

export function gainHtml(gains: Partial<Record<AttrKey, number>> | undefined, gk = false): string {
  if (!gains) return ''
  return (Object.entries(gains) as [AttrKey, number][])
    .filter(([, value]) => value > 0.01)
    .map(([key, value]) => {
      const text = `${esc(attrLabel(key))} +${displayGain(key, value, gk).toFixed(1)}`
      return isMainAttr(key, gk) ? text : `<span class="hidden-attr">${text}</span>`
    })
    .join(' · ')
}

export function attrsOf(player: Player, gk: boolean): AttrKey[] {
  const field: AttrKey[] = ['passing', 'firstTouch', 'dribbling', 'shooting', 'tackling', 'heading', 'vision', 'decisions', 'offBall', 'defPos', 'anticipation', 'composure', 'teamwork', 'acceleration', 'speed', 'agility', 'strength', 'endurance']
  return gk ? [...field, 'reflexes', 'handling', 'rushing', 'oneOnOne'] : field
}


/** 赛程/战报里的环境短标签：天气 · 场地 · 风（S6+ 附带气温）。 */
export function environmentCompactLabel(environment?: MatchEnvironment | null): string {
  if (!environment) return '标准晴天'
  const tempSuffix = typeof environment.temperature === 'number' && Number.isFinite(environment.temperature)
    ? ` · ${Math.round(environment.temperature)}°C`
    : ''
  if (environment.weather === 'clear' && environment.surface === 'mud') {
    const wind = environment.windSpeed > 0.1 ? `${WIND_DIRECTIONS[environment.windDir].label} ${Math.round(environment.windSpeed)}m/s` : '无风'
    return `雨后 · 泥地 · ${wind}${tempSuffix}`
  }
  const weather = environment.weather === 'clear' ? '晴' : environment.weather === 'rain' ? '雨' : environment.weather === 'snow' ? '雪' : '扬沙'
  const surface = environment.surface === 'grass' ? '草皮' : environment.surface === 'mud' ? '泥地' : environment.surface === 'snow' ? '积雪' : '沙地'
  const wind = environment.windSpeed > 0.1 ? `${WIND_DIRECTIONS[environment.windDir].label} ${Math.round(environment.windSpeed)}m/s` : '无风'
  return `${weather} · ${surface} · ${wind}${tempSuffix}`
}

/** 环境的可读提示：先说来向，再说球路偏向，最后附既有物理边界。 */
export function environmentTooltip(environment?: MatchEnvironment | null): string {
  if (!environment) return '标准晴天 · 标准草皮 · 无风'
  return `${officialEnvironmentSummary(environment)}。${officialWindFromText(environment)}；${officialWindTowardText(environment)}。${officialEnvironmentHint(environment)}`
}

/** 赛程/战报里的环境标签（带完整提示）。 */
export function environmentTag(environment?: MatchEnvironment | null): string {
  if (!environment) return ''
  return `<span class="tag env-tag" title="${esc(environmentTooltip(environment))}">${esc(environmentCompactLabel(environment))}</span>`
}
