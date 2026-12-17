/**
 * FM 风格的正文着色：标题与正文分层，正文里的专有名词 / 关键字用不同颜色标出。
 *   kw-person  人名（球员、教练）
 *   kw-club    俱乐部名
 *   kw-tactic  战术术语、阵型、战术风格、比赛计划
 *   kw-zone    位置与场上区域
 *   kw-num     数字、比分与计量（球数、分钟、体能点数、百分比）
 *   kw-good / kw-warn / kw-bad  比赛状态词（进球 / 黄牌 / 红牌、受伤）
 * 文本先转义再着色，只会生成固定的 <em class="kw …"> 标签，不会把原文当 HTML。
 */
import { esc } from './format.ts'
import './fm-text.css'

export type KeywordKind = 'person' | 'club' | 'tactic' | 'zone' | 'num' | 'good' | 'warn' | 'bad'

const TACTIC_TERMS = [
  '高位逼抢', '高位压迫', '持续高压', '高压', '反抢', '快速反击', '一击反攻', '反击', '低位防守', '低位',
  '传中', '争顶', '第二落点', '倒三角', '拉开宽度', '宽度', '无效控球', '控球', '倒脚', '短传配合', '连续短传',
  '直塞', '身后追防', '身后', '地面推进', '低平球', '压迫', '进攻节奏', '节奏', '换人名额', '换人', '体能',
  '人数优势', '定位球', '套边', '前插', '后插上', '盘带', '一对一', '防线', '三线距离', '队形', '接应距离',
  '近距离接应', '接应', '传球路线', '传球通道', '高球落点', '高球', '纵深', '换位', '轮换', '围抢', '支点',
  '出球', '僵局', '制胜球', '提速', '造越位', '越位陷阱', '区域防守', '人盯人', '长传', '防反',
]
const ZONE_TERMS = [
  '门将', '中卫', '边后卫', '后卫', '后腰', '中场', '边路', '中路', '锋线', '中锋', '前锋', '终结者', '边锋',
  '禁区前沿', '禁区', '两翼', '边线', '前场', '后场', '肋部', '第一道压迫',
]
/** 比赛状态词：解说与战报里始终着色。 */
const STATUS_TERMS: [string, KeywordKind][] = [
  ['进球', 'good'], ['破门', 'good'], ['绝杀', 'good'], ['帽子戏法', 'good'], ['梅开二度', 'good'], ['零封', 'good'],
  ['黄牌', 'warn'], ['红牌', 'bad'], ['两黄变一红', 'bad'], ['乌龙球', 'bad'], ['受伤', 'bad'], ['伤退', 'bad'],
]

export type FmRichOptions = {
  /** 以人名色标出的专有名词（球员 / 教练），优先级最高。 */
  people?: readonly string[]
  /** 以俱乐部色标出的队名。 */
  clubs?: readonly string[]
  /** 额外的战术专有名词（阵型、战术风格、比赛计划名）。 */
  tactics?: readonly string[]
  /** false 时不套用内置的战术 / 位置词典（解说等高频文本只标人名、队名、状态词和数字）。 */
  dict?: boolean
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

type Compiled = { pattern: RegExp; kinds: Map<string, KeywordKind> }
const cache = new Map<string, Compiled>()

function compile(options: FmRichOptions, raw = false): Compiled {
  const enc = raw ? (v: string) => v : esc
  const key = `${raw ? 'r' : 'e'}${options.dict === false ? 0 : 1}\u0001${(options.people ?? []).join('\u0002')}\u0001${(options.clubs ?? []).join('\u0002')}\u0001${(options.tactics ?? []).join('\u0002')}`
  const hit = cache.get(key)
  if (hit) return hit
  const kinds = new Map<string, KeywordKind>()
  if (options.dict !== false) {
    for (const term of TACTIC_TERMS) kinds.set(enc(term), 'tactic')
    for (const term of ZONE_TERMS) kinds.set(enc(term), 'zone')
  }
  for (const [term, kind] of STATUS_TERMS) kinds.set(enc(term), kind)
  for (const term of options.tactics ?? []) if (term) kinds.set(enc(term), 'tactic')
  for (const term of options.clubs ?? []) if (term) kinds.set(enc(term), 'club')
  for (const term of options.people ?? []) if (term && term.length > 1) kinds.set(enc(term), 'person')
  const terms = [...kinds.keys()].sort((a, b) => b.length - a.length).map(escapeRegExp)
  // HTML 实体整体跳过，避免把 &#39; 里的数字当成关键字；专有名词先于数字匹配，阵型 4-4-2 整体着色。
  const pattern = new RegExp(`(&[#\\w]+;)|(${terms.join('|')})|([+-]?\\d+(?:\\.\\d+)?(?:\\s?[:：]\\s?\\d+)?\\s?(?:分钟|个|球|场|点|轮|天|小时|%|m/s|°C)?)`, 'g')
  const compiled = { pattern, kinds }
  if (cache.size > 64) cache.delete(cache.keys().next().value as string)
  cache.set(key, compiled)
  return compiled
}

/** 把一段纯文本转成带关键字着色的安全 HTML。 */
export function fmRich(text: string, options: FmRichOptions = {}): string {
  const { pattern, kinds } = compile(options)
  return esc(text).replace(pattern, (match, entity: string | undefined, term: string | undefined) => {
    if (entity) return match
    if (term) return kw(match, kinds.get(match) ?? 'tactic', true)
    return kw(match, 'num', true)
  })
}

/** 纯文本分段（不转义，供 DOM 构建的场景如悬浮提示使用）：kind 为空表示普通文字。 */
export function fmSegments(text: string, options: FmRichOptions = {}): { text: string; kind?: KeywordKind }[] {
  const { pattern, kinds } = compile(options, true)
  const out: { text: string; kind?: KeywordKind }[] = []
  let cursor = 0
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0
    if (index > cursor) out.push({ text: text.slice(cursor, index) })
    out.push(match[2] ? { text: match[0], kind: kinds.get(match[0]) ?? 'tactic' } : match[3] ? { text: match[0], kind: 'num' } : { text: match[0] })
    cursor = index + match[0].length
  }
  if (cursor < text.length) out.push({ text: text.slice(cursor) })
  return out
}

/** 单个专有名词着色；raw=true 表示 text 已转义。 */
export function kw(text: string, kind: KeywordKind, raw = false): string {
  return `<em class="kw kw-${kind}">${raw ? text : esc(text)}</em>`
}
