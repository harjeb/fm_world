/**
 * 巅峰之路 · 第 221 关起的教练场上加成（设计 §3.4）。
 *
 * 对手教练给每名在场 AI 球员直接加**属性点**（球员面板的主属性单位，15 点 ≈ 1 点评分）：
 * 1. 第 220 关为 0，221 起每关都增加，点数严格逐关递增；
 * 2. 每十关一个主主题，集中给两项匹配战术的主属性，章内比例固定，整数余量归次属性；
 * 3. 加成独立于球员培养上限与常规属性上限，在结算评分**封顶之后**叠加，首发与替补上场都生效；
 * 4. 球员存档属性、潜力与 CA 不变，只影响本场比赛。
 */
import type { AttrKey } from '../types.ts'
import { MAIN_ATTR_SCALE, isMainAttr } from '../scale.ts'

export type CoachBonusTheme = {
  /** 展示用的战术主题名。 */
  label: string
  /** 主属性与它的占比。 */
  main: AttrKey
  ratio: number
  sub: AttrKey
}

/** 每名球员本场的教练加成（属性点；与球员属性的单位一致）。 */
export type PeakCoachBonus = {
  main: AttrKey
  mainPoints: number
  sub: AttrKey
  subPoints: number
}

/** 每十关一个主题，十个主题循环；只用外场主属性。 */
const THEMES: readonly CoachBonusTheme[] = [
  { label: '组织反抢', main: 'passing', ratio: 0.5, sub: 'tackling' },
  { label: '控球推进', main: 'passing', ratio: 0.6, sub: 'dribbling' },
  { label: '持球推进', main: 'dribbling', ratio: 0.5, sub: 'speed' },
  { label: '低位对抗', main: 'tackling', ratio: 0.5, sub: 'strength' },
  { label: '快速传递', main: 'passing', ratio: 0.6, sub: 'acceleration' },
  { label: '禁区终结', main: 'shooting', ratio: 0.5, sub: 'dribbling' },
  { label: '强攻', main: 'strength', ratio: 0.5, sub: 'shooting' },
  { label: '快速反击', main: 'speed', ratio: 0.4, sub: 'acceleration' },
  { label: '拦截转换', main: 'tackling', ratio: 0.5, sub: 'passing' },
  { label: '冲击', main: 'speed', ratio: 0.5, sub: 'strength' },
]

/** 门将按同一主题读取实际动作会用到的属性。 */
const GK_MAP: Partial<Record<AttrKey, AttrKey>> = {
  passing: 'passing',
  shooting: 'handling',
  dribbling: 'rushing',
  tackling: 'oneOnOne',
  strength: 'oneOnOne',
  speed: 'rushing',
  acceleration: 'reflexes',
  heading: 'oneOnOne',
  vision: 'passing',
  anticipation: 'oneOnOne',
  composure: 'composure',
  teamwork: 'composure',
  endurance: 'reflexes',
  agility: 'reflexes',
}

/**
 * 每名球员本场的教练加成总点数。220 关为 0；221–230 每关 +10；
 * 231–300 为 `100 + floor((关卡-230) × 150/70)`；301–400 每关 +2；401 起每关 +1。
 */
export function peakCoachBonusPoints(stage: number): number {
  const value = Math.round(stage)
  if (!Number.isFinite(value) || value <= 220) return 0
  if (value <= 230) return (value - 220) * 10
  if (value <= 300) return 100 + Math.floor(((value - 230) * 150) / 70)
  if (value <= 400) return 250 + (value - 300) * 2
  return 450 + (value - 400)
}

/** 该关卡使用的主主题（每十关一个，循环）。 */
export function peakCoachBonusTheme(stage: number): CoachBonusTheme {
  const value = Math.max(221, Math.round(stage))
  const chapter = Math.floor((value - 221) / 10)
  return THEMES[((chapter % THEMES.length) + THEMES.length) % THEMES.length]
}

/**
 * 该关卡的教练加成表；220 关及以前没有加成（返回 undefined）。
 * 主属性取 `round(总点数 × 占比)`，余数全部给次属性，保证两者之和等于总点数。
 */
export function peakCoachBonus(stage: number): PeakCoachBonus | undefined {
  const total = peakCoachBonusPoints(stage)
  if (total <= 0) return undefined
  const theme = peakCoachBonusTheme(stage)
  const mainPoints = Math.round(total * theme.ratio)
  return { main: theme.main, mainPoints, sub: theme.sub, subPoints: total - mainPoints }
}

/** 把同一张加成表换算成某名球员实际用到的属性（门将走映射表）。 */
export function peakCoachBonusForPlayer(
  bonus: PeakCoachBonus | undefined,
  isGoalkeeper: boolean,
): Partial<Record<AttrKey, number>> | undefined {
  if (!bonus) return undefined
  const out: Partial<Record<AttrKey, number>> = {}
  const add = (key: AttrKey, points: number): void => {
    const resolved = isGoalkeeper ? GK_MAP[key] ?? (isMainAttr(key, true) ? key : 'composure') : key
    if (points <= 0) return
    out[resolved] = (out[resolved] ?? 0) + points
  }
  add(bonus.main, bonus.mainPoints)
  add(bonus.sub, bonus.subPoints)
  return Object.keys(out).length ? out : undefined
}

/** 评分增量：15 点属性 ≈ 1 点评分（与 `MAIN_ATTR_SCALE` 一致）。 */
export function coachBonusRating(points: number): number {
  return points / MAIN_ATTR_SCALE
}

/** 展示用摘要：`组织反抢 · 传球 +50、抢断 +50`（220 关及以前返回空串）。 */
export function peakCoachBonusText(stage: number, labelOf: (key: AttrKey) => string): string {
  const bonus = peakCoachBonus(stage)
  if (!bonus) return ''
  const theme = peakCoachBonusTheme(stage)
  const parts = [`${labelOf(bonus.main)} +${bonus.mainPoints}`]
  if (bonus.subPoints > 0) parts.push(`${labelOf(bonus.sub)} +${bonus.subPoints}`)
  return `${theme.label} · ${parts.join('、')}`
}

/** 教练加成是否在某个关卡生效。 */
export function hasPeakCoachBonus(stage: number): boolean {
  return peakCoachBonusPoints(stage) > 0
}
