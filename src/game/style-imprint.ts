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
