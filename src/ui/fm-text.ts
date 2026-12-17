/**
 * FM 风格的正文着色：标题与正文分层，正文里的专有名词 / 关键字用不同颜色标出。
 *   kw-person  人名（球员、教练）
 *   kw-tactic  战术术语、阵型、战术风格、比赛计划
 *   kw-zone    位置与场上区域
 *   kw-num     数字与计量（球数、分钟、体能点数）
 * 文本先转义再着色，只会生成固定的 <em class="kw …"> 标签，不会把原文当 HTML。
 */
import { esc } from './format.ts'
import './fm-text.css'

export type KeywordKind = 'person' | 'tactic' | 'zone' | 'num'

const TACTIC_TERMS = [
  '高位逼抢', '高位压迫', '持续高压', '高压', '反抢', '快速反击', '一击反攻', '反击', '低位防守', '低位',
  '传中', '争顶', '第二落点', '倒三角', '拉开宽度', '宽度', '无效控球', '控球', '倒脚', '短传配合', '连续短传',
  '直塞', '身后追防', '身后', '地面推进', '低平球', '压迫', '进攻节奏', '节奏', '换人名额', '换人', '体能',
  '人数优势', '定位球', '套边', '前插', '后插上', '盘带', '一对一', '防线', '三线距离', '队形', '接应距离',
  '近距离接应', '接应', '传球路线', '传球通道', '高球落点', '高球', '纵深', '换位', '轮换', '围抢', '支点',
  '出球', '僵局', '制胜球', '提速',
]
const ZONE_TERMS = [
  '门将', '中卫', '边后卫', '后卫', '后腰', '中场', '边路', '中路', '锋线', '中锋', '前锋', '终结者', '边锋',
  '禁区前沿', '禁区', '两翼', '边线', '前场', '后场', '肋部', '第一道压迫',
]

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 把一段纯文本转成带关键字着色的安全 HTML。
 * @param people 需要以人名色标出的专有名词（球员 / 教练），优先级最高。
 * @param tactics 额外的战术专有名词（阵型、战术风格、比赛计划名）。
 */
export function fmRich(text: string, options: { people?: string[]; tactics?: string[] } = {}): string {
  const kinds = new Map<string, KeywordKind>()
  for (const term of TACTIC_TERMS) kinds.set(esc(term), 'tactic')
  for (const term of ZONE_TERMS) kinds.set(esc(term), 'zone')
  for (const term of options.tactics ?? []) if (term) kinds.set(esc(term), 'tactic')
  for (const term of options.people ?? []) if (term) kinds.set(esc(term), 'person')
  const terms = [...kinds.keys()].sort((a, b) => b.length - a.length).map(escapeRegExp)
  // HTML 实体整体跳过，避免把 &#39; 里的数字当成关键字；专有名词先于数字匹配，阵型 4-4-2 整体着色。
  const pattern = new RegExp(`(&[#\\w]+;)|(${terms.join('|')})|(\\d+(?:\\.\\d+)?\\s?(?:分钟|个|球|场|点|轮|%|m/s|°C)?)`, 'g')
  return esc(text).replace(pattern, (match, entity: string | undefined, term: string | undefined) => {
    if (entity) return match
    if (term) return kw(match, kinds.get(match) ?? 'tactic', true)
    return kw(match, 'num', true)
  })
}

/** 单个专有名词着色；raw=true 表示 text 已转义。 */
export function kw(text: string, kind: KeywordKind, raw = false): string {
  return `<em class="kw kw-${kind}">${raw ? text : esc(text)}</em>`
}
