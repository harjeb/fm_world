import { detailedPositionValue, mainDetailedPosition } from './detailed-positions.ts'
import { hashString } from './rng.ts'
import type { SeasonCupId } from './season-cups.ts'
import type { DetailedPosition, GameState, MatchRecord, Player, PlayerMatchStats } from './types.ts'

export const STYLE_IMPRINT_SEASON = 5
export const STYLE_IMPRINT_GOLD_XP = 80
export const STYLE_IMPRINT_MAX_XP = 240
const MATCH_XP_CAP = 20
const OFFICIAL_CUPS = new Set<string>(['community', 'league', 'champions', 'cross', 'legend', 'promotion'] satisfies SeasonCupId[])

export const STYLE_IMPRINT_GROUPS = [
  { label: '门将', positions: ['GK'], routes: [
    ['seal-angle', '封角者', 8], ['claim-cross', '高球裁决', 4], ['quick-release', '快发门将', 4],
  ] },
  { label: '中卫', positions: ['CB'], routes: [
    ['box-wall', '禁区壁垒', 8], ['chase-behind', '身后追猎', 4], ['clear-the-air', '高球清场', 4],
  ] },
  { label: '边后卫', positions: ['LB', 'RB'], routes: [
    ['touchline-lock', '边线锁门', 4], ['overlap-outside', '叠瓦插上', 4], ['byline-cutback', '倒三角回做', 8],
  ] },
  { label: '后腰／中前卫', positions: ['DMF', 'CMF'], routes: [
    ['half-turn', '半转身', 2], ['one-touch-link', '一脚串联', 2], ['second-contact', '第二落点', 2],
  ] },
  { label: '前腰／影锋', positions: ['AMF', 'SS'], routes: [
    ['final-through', '最后一传', 4], ['blindside-arrival', '盲侧偷跑', 8], ['drop-and-release', '回撤策应', 4],
  ] },
  { label: '边前卫／边锋', positions: ['LMF', 'RMF', 'LWF', 'RWF'], routes: [
    ['inside-strong-foot', '逆足内切', 8], ['touchline-carry', '贴线长冲', 2], ['early-far-cross', '后点早传', 4],
  ] },
  { label: '中锋', positions: ['CF'], routes: [
    ['box-rebound', '门前捡漏', 8], ['near-post-run', '抢前点', 8], ['layoff-wall', '中锋做墙', 4],
  ] },
] as const satisfies readonly { label: string; positions: readonly DetailedPosition[]; routes: readonly (readonly [string, string, 2 | 4 | 8])[] }[]

export type StyleImprintId = typeof STYLE_IMPRINT_GROUPS[number]['routes'][number][0]
export type StyleImprint = { id: StyleImprintId; xp: number }
export type StyleImprintGain = { playerId: string; name: string; id: StyleImprintId; before: number; after: number; base: number; actionXp: number; actions: number }

export const STYLE_IMPRINT_ACTION_HINTS: Record<StyleImprintId, string> = {
  'claim-cross': '在本方禁区摘住对手的活球高传中。彩色也覆盖边路斜吊。',
  'quick-release': '抱住对手的射门后，四秒内把第一脚球传给前方队友。',
  'box-wall': '在本方禁区站上射门线路，实际封堵对手的射门。',
  'chase-behind': '回追越过防线的身后球，抢在对手前夺回球权。',
  'clear-the-air': '在本方禁区赢下第一落点争顶，头球解围出禁区或顶给队友。',
  'overlap-outside': '从持球队友身后沿同侧外线套上，在队友前方接稳他的传球。',
  'byline-cutback': '在底线附近送出倒三角地滚球，让点球点附近的队友接稳。',
  'second-contact': '在解围、头球摆渡或封堵后的首次散球争抢中控住球。',
  'final-through': '从进攻三区送出地面直塞，让前插队友在禁区内控球。',
  'blindside-arrival': '从队友身后斜插进禁区，在持球者的另一侧接稳传球。',
  'drop-and-release': '从对方防线回撤至少四米接球，三秒内成功分给正在前插的队友。',
  'inside-strong-foot': '从边路持球内切至少五米，离开边线走廊后四秒内用惯用脚射正。',
  'touchline-carry': '沿同一侧边线连续向前冲刺带球十二米，并保住球权。',
  'early-far-cross': '在进攻三区下底前送高传中，直接找到后点队友。',
  'box-rebound': '队友射门形成反弹后，四秒内在禁区直接补射并射正。',
  'near-post-run': '迎着边路传中从外围抢到近门柱，用第一脚触球射正。',
  'layoff-wall': '在进攻三区背身接球，三秒内用第一脚短传成功回做。',
  'seal-angle': '近门单刀时强化扑救，扑住或扑出射正球可加快成长。',
  'touchline-lock': '本方半场靠近边线时强化一对一抢断，干净夺回球权可加快成长。',
  'half-turn': '贴身受压时接稳队友地滚球可加快成长。金色强化接球，彩色还强化接稳后的第一脚快速短传。',
  'one-touch-link': '接稳队友的地滚球后不带球，立即完成第一脚短传可加快成长。金色和彩色强化这脚出球。',
}

export const STYLE_IMPRINT_EFFECT_HINTS: Record<StyleImprintId, string> = {
  'seal-angle': '金→彩：单刀扑救时，一对一 +4.5 → +5.5，扑救反应 +2。',
  'claim-cross': '金→彩：争抢高传中时，手控球 +4.5、出击 +2；彩色额外覆盖边路斜吊。',
  'quick-release': '金→彩：抱住射门后快速向前传球，传球 +4.5 → +5.5。',
  'box-wall': '金→彩：禁区内封堵射门时，防守站位 +4.5 → +5.5，预判 +2。',
  'chase-behind': '金→彩：回追身后球的前 3 秒，爆发 +4.5 → +5.5。',
  'clear-the-air': '金→彩：禁区内防守高球第一落点时，头球 +4.5 → +5.5，强壮 +2。',
  'touchline-lock': '金→彩：本方半场边线一对一抢断时，抢断 +4.5 → +5.5，防守站位 +2。',
  'overlap-outside': '金→彩：无球外侧套上前 3 秒，爆发 +4.5 → +5.5。',
  'byline-cutback': '金→彩：底线附近向禁区中央倒三角回传时，传球 +4.5 → +5.5。',
  'half-turn': '金色：受压接球时第一脚触球 +4.5、镇定 +2；彩色额外强化接稳后 2 秒内的首脚短传，传球 +1.5。',
  'one-touch-link': '金→彩：接球后 1.5 秒内未带球的首脚短传，传球 +4.5 → +5.5。',
  'second-contact': '金→彩：解围、头球摆渡或封堵后的首次散球争抢，预判 +4.5 → +5.5。',
  'final-through': '金→彩：进攻三区直塞给禁区内前插队友时，传球 +4.5 → +5.5，视野 +2。',
  'blindside-arrival': '金→彩：从队友身后斜插禁区的前 3 秒，无球跑位 +4.5 → +5.5。',
  'drop-and-release': '金→彩：回撤接球时第一脚触球 +2；3 秒内分球给前插队友时传球 +4.5 → +5.5。',
  'inside-strong-foot': '金→彩：边路内切后用惯用脚射门时，射门 +4.5 → +5.5。',
  'touchline-carry': '金→彩：贴线向前冲刺带球时，带球移速损失缩减 15% → 20%，最多返还基础速度的 3 个百分点。',
  'early-far-cross': '金→彩：进攻三区下底前高传后点时，传球 +4.5 → +5.5。',
  'box-rebound': '金→彩：队友射门产生反弹后 4 秒内禁区直接补射，射门 +4.5 → +5.5。',
  'near-post-run': '金→彩：抢近门柱接边路传中直接终结时，射门或头球评分 +4.5 → +5.5。',
  'layoff-wall': '金→彩：背身接球时第一脚触球 +2；3 秒内首脚短传回做时，传球 +4.5 → +5.5。',
}

const routes = new Map(STYLE_IMPRINT_GROUPS.flatMap(({ positions, routes }) => routes.map(([id, name, xpPerAction]) => [id, { name, xpPerAction, keeper: positions[0] === 'GK', positions }] as const)))

export function styleImprintRoute(id: StyleImprintId) {
  return routes.get(id)!
}

export function isStyleImprintId(id: unknown): id is StyleImprintId {
  return typeof id === 'string' && routes.has(id as StyleImprintId)
}

export function readStyleImprint(value: unknown): StyleImprint | undefined {
  if (!value || typeof value !== 'object') return undefined
  const { id, xp } = value as StyleImprint
  if (!isStyleImprintId(id) || !Number.isInteger(xp) || xp < 0 || xp > STYLE_IMPRINT_MAX_XP) return undefined
  return { id, xp }
}

export function styleImprintTier(xp: number): 'learning' | 'gold' | 'rainbow' {
  return xp >= STYLE_IMPRINT_MAX_XP ? 'rainbow' : xp >= STYLE_IMPRINT_GOLD_XP ? 'gold' : 'learning'
}

export function canChooseStyleImprint(player: Pick<Player, 'positions' | 'detailedPositions'> & Partial<Pick<Player, 'style'>>, id: StyleImprintId): boolean {
  return (styleImprintRoute(id).positions as readonly DetailedPosition[]).some(position => detailedPositionValue(player, position) >= 85)
}

export function selectStyleImprint(game: Pick<GameState, 'roster' | 'season' | 'activeMatch'>, playerId: unknown, id: unknown, locked = false): { ok: true; changed: boolean } | { ok: false; error: string } {
  if (game.season.index < STYLE_IMPRINT_SEASON) return { ok: false, error: '本赛季尚未开放风格烙印' }
  if (locked || game.activeMatch) return { ok: false, error: '阵容锁定或比赛进行中，不能更换风格烙印' }
  const player = game.roster.find(p => p.id === playerId)
  if (!player || (player.youthOrigin && player.youthOrigin.promotedAt === undefined)) return { ok: false, error: '只能为本队正式球员选择风格烙印' }
  if (!isStyleImprintId(id)) return { ok: false, error: '风格烙印不存在' }
  if (player.styleImprint?.id === id) return { ok: true, changed: false }
  if (!canChooseStyleImprint(player, id)) return { ok: false, error: '该烙印对应位置的熟练度须达到 85' }
  player.styleImprint = { id, xp: 0 }
  return { ok: true, changed: true }
}

export function ensureAIStyleImprints(players: readonly Player[], season: number): boolean {
  if (season < STYLE_IMPRINT_SEASON) return false
  let changed = false
  for (const player of players) {
    if (player.styleImprint) continue
    const position = mainDetailedPosition(player)
    const eligible = STYLE_IMPRINT_GROUPS.filter(group => canChooseStyleImprint(player, group.routes[0][0]))
    const group = eligible.find(g => (g.positions as readonly DetailedPosition[]).includes(position!)) ?? eligible[0]
    if (!group) continue
    const [id] = group.routes[hashString(player.id) % group.routes.length]
    player.styleImprint = { id, xp: 0 }
    changed = true
  }
  return changed
}

/** One call on a confirmed action result, never at the point where its odds are sampled. */
export function recordStyleImprintAction(stats: PlayerMatchStats, id: StyleImprintId): void {
  if (stats.styleImprintId === id) stats.styleImprintActions = (stats.styleImprintActions ?? 0) + 1
}

export function isStyleImprintMatch(record: Pick<MatchRecord, 'seasonIndex' | 'isLeague' | 'mode' | 'cupId'>): boolean {
  const cup = record.mode === 'cup' && record.cupId?.startsWith('season-') && OFFICIAL_CUPS.has(record.cupId.slice('season-'.length))
  return (record.seasonIndex ?? 0) >= STYLE_IMPRINT_SEASON && (record.isLeague || !!cup)
}

/** 只接受引擎从锁定阵容记录的烙印，不给未选路线或赛后换路线的球员补发经验。调用方以赛程/已应用比赛 ID 保证只调用一次。 */
export function awardStyleImprintXp(players: readonly Player[], record: Parameters<typeof isStyleImprintMatch>[0] & Pick<MatchRecord, 'playerStats'>, side: PlayerMatchStats['side']): StyleImprintGain[] {
  if (!isStyleImprintMatch(record)) return []
  const byId = new Map(players.map(player => [player.id, player]))
  const gains: StyleImprintGain[] = []
  for (const stat of record.playerStats) {
    if (stat.side !== side || !stat.styleImprintId || !stat.position || !Number.isFinite(stat.minutes)) continue
    const playerId = stat.sourceId ?? stat.playerId.slice(side.length + 1)
    const player = byId.get(playerId)
    const imprint = player?.styleImprint
    if (!imprint || imprint.id !== stat.styleImprintId || imprint.xp >= STYLE_IMPRINT_MAX_XP) continue
    if (styleImprintRoute(imprint.id).keeper !== (stat.position === 'GK')) continue
    const base = stat.minutes >= 45 ? 8 : stat.minutes >= 5 ? 5 : 0
    const actions = Number.isSafeInteger(stat.styleImprintActions) ? Math.max(0, stat.styleImprintActions!) : 0
    const actionXp = actions * styleImprintRoute(imprint.id).xpPerAction
    if (!base && !actionXp) continue
    const after = Math.min(STYLE_IMPRINT_MAX_XP, imprint.xp + Math.min(MATCH_XP_CAP, base + actionXp))
    player.styleImprint = { id: imprint.id, xp: after }
    gains.push({ playerId, name: player.name, id: imprint.id, before: imprint.xp, after, base, actionXp, actions })
    byId.delete(playerId)
  }
  return gains
}
