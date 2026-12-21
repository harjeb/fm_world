import type { GameState } from './types.ts'

export const RIVALRY_MIN_SEASON = 7
export const MAX_ACTIVE_RIVALRIES = 3

export type RivalryHeat = 1 | 2 | 3
export type RivalryReason = 'classic' | 'title_race' | 'cup_grudge' | 'poaching'

export type ClubRivalry = {
  opponentId: string
  opponentName: string
  label: string
  heat: RivalryHeat
  reason: RivalryReason
  createdSeason: number
  wins: number
  draws: number
  losses: number
  grudgeCount?: number
}

export type DerbyMatchInfo = {
  opponentId: string
  opponentName: string
  label: string
  heat: RivalryHeat
  heatLabel: string
  reason: RivalryReason
  isClassic: boolean
  homeTicketBonusRate: number
  winFanBonusRate: number
  record: { wins: number; draws: number; losses: number }
}

type ClassicDerbyDef = {
  a: { id?: string; names: string[] }
  b: { id?: string; names: string[] }
  label: string
  heat: RivalryHeat
}

export const CLASSIC_DERBY_PAIRS: readonly ClassicDerbyDef[] = [
  { a: { id: 'ai_01', names: ['皇家马德里'] }, b: { id: 'ai_06', names: ['巴塞罗那'] }, label: '西班牙国家德比', heat: 3 },
  { a: { id: 'ai_02', names: ['曼城'] }, b: { id: 'ai_04', names: ['利物浦'] }, label: '英超巅峰德比', heat: 3 },
  { a: { id: 'ai_08', names: ['阿森纳'] }, b: { id: 'ai_11', names: ['切尔西'] }, label: '伦敦德比', heat: 2 },
  { a: { id: 'ai_03', names: ['拜仁慕尼黑'] }, b: { id: 'ai_13', names: ['多特蒙德'] }, label: '德国国家德比', heat: 3 },
  { a: { id: 'ai_07', names: ['国际米兰'] }, b: { id: 'ai_12', names: ['尤文图斯'] }, label: '意大利国家德比', heat: 3 },
  { a: { id: 'ai_15', names: ['博卡青年'] }, b: { id: 'ai_16', names: ['河床'] }, label: '阿根廷超级德比', heat: 3 },
  { a: { id: 'ai_10', names: ['利雅得新月'] }, b: { id: 'ai_18', names: ['利雅得胜利'] }, label: '利雅得德比', heat: 2 },
  { a: { id: 'ai_09', names: ['弗拉门戈'] }, b: { id: 'ai_17', names: ['帕尔梅拉斯'] }, label: '巴西国家德比', heat: 2 },
  // 跨级/同城经典对决（按俱乐部名称匹配）
  { a: { names: ['国际米兰'] }, b: { names: ['AC米兰', '米兰'] }, label: '米兰德比', heat: 3 },
  { a: { names: ['曼城'] }, b: { names: ['曼联', '曼彻斯特联'] }, label: '曼市德比', heat: 3 },
  { a: { names: ['利物浦'] }, b: { names: ['曼联', '曼彻斯特联'] }, label: '双红会', heat: 3 },
  { a: { names: ['阿森纳'] }, b: { names: ['托特纳姆热刺', '热刺'] }, label: '北伦敦德比', heat: 3 },
  { a: { names: ['皇家马德里'] }, b: { names: ['马德里竞技', '马竞'] }, label: '马德里德比', heat: 3 },
  { a: { names: ['巴黎圣日耳曼'] }, b: { names: ['马赛'] }, label: '法国国家德比', heat: 2 },
  { a: { names: ['阿贾克斯'] }, b: { names: ['费耶诺德'] }, label: '荷兰国家德比', heat: 2 },
  { a: { names: ['本菲卡'] }, b: { names: ['波尔图'] }, label: '葡萄牙国家德比', heat: 2 },
]

export function isRivalryUnlocked(seasonIndex: number): boolean {
  return Number.isFinite(seasonIndex) && seasonIndex >= RIVALRY_MIN_SEASON
}

export function rivalryHeatLabel(heat: RivalryHeat): string {
  if (heat >= 3) return '世纪德比'
  if (heat === 2) return '死敌对决'
  return '宿敌之战'
}

export function rivalryReasonLabel(reason: RivalryReason): string {
  switch (reason) {
    case 'classic': return '历史经典德比'
    case 'title_race': return '争冠宿敌'
    case 'cup_grudge': return '杯赛宿怨'
    case 'poaching': return '转会挖角恩怨'
  }
}

export function derbyHomeTicketBonusRate(heat: RivalryHeat): number {
  return heat >= 3 ? 0.25 : 0.18
}

export function derbyWinFanBonusRate(_heat: RivalryHeat): number {
  return 0.4
}

type ClubRef = { id?: string; squadKey?: string; name?: string }

function matchesSide(ref: ClubRef, side: ClassicDerbyDef['a']): boolean {
  if (side.id && (ref.id === side.id || ref.squadKey === side.id)) return true
  if (ref.name) {
    const trimmed = ref.name.trim()
    if (side.names.includes(trimmed)) return true
  }
  return false
}

export function findClassicDerby(a: ClubRef, b: ClubRef): { label: string; heat: RivalryHeat } | null {
  for (const pair of CLASSIC_DERBY_PAIRS) {
    if ((matchesSide(a, pair.a) && matchesSide(b, pair.b)) || (matchesSide(a, pair.b) && matchesSide(b, pair.a))) {
      return { label: pair.label, heat: pair.heat }
    }
  }
  return null
}

function playerClubRef(game: GameState): ClubRef {
  const club = game.world?.clubs.find((c) => c.id === 'player')
  return { id: 'player', squadKey: club?.squadKey, name: game.clubName || club?.name }
}

function opponentClubRef(game: GameState, opponentId: string): ClubRef {
  const club = game.world?.clubs.find((c) => c.id === opponentId || c.squadKey === opponentId)
  const team = game.aiTeams.find((t) => t.id === opponentId)
  return {
    id: opponentId,
    squadKey: club?.squadKey,
    name: club?.name ?? team?.name ?? opponentId,
  }
}

function findStoredRivalry(game: GameState, opponentId: string, opponentSquadKey?: string): ClubRivalry | undefined {
  const list = game.rivalries
  if (!list?.length) return undefined
  return list.find((r) => r.opponentId === opponentId || (opponentSquadKey && r.opponentId === opponentSquadKey))
}

/**
 * 解析当前玩家与指定对手是否构成宿敌/德比战。
 * S7 起生效，综合已存储动态宿敌与经典历史德比。
 */
export function resolveDerbyInfo(game: GameState, opponentId: string): DerbyMatchInfo | null {
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  if (!isRivalryUnlocked(seasonIndex) || !opponentId || opponentId === 'player') return null
  const me = playerClubRef(game)
  const opp = opponentClubRef(game, opponentId)
  const stored = findStoredRivalry(game, opponentId, opp.squadKey)
  const classic = findClassicDerby(me, opp)
  if (!stored && !classic) return null
  const heat: RivalryHeat = stored && classic
    ? (Math.max(stored.heat, classic.heat) as RivalryHeat)
    : (stored?.heat ?? classic!.heat)
  const reason: RivalryReason = classic ? 'classic' : stored!.reason
  const label = classic ? classic.label : stored!.label
  return {
    opponentId: stored?.opponentId ?? opp.squadKey ?? opponentId,
    opponentName: opp.name ?? stored?.opponentName ?? opponentId,
    label,
    heat,
    heatLabel: rivalryHeatLabel(heat),
    reason,
    isClassic: Boolean(classic),
    homeTicketBonusRate: derbyHomeTicketBonusRate(heat),
    winFanBonusRate: derbyWinFanBonusRate(heat),
    record: {
      wins: stored?.wins ?? 0,
      draws: stored?.draws ?? 0,
      losses: stored?.losses ?? 0,
    },
  }
}

/**
 * 动态建立或升级宿敌关系（最多保留 MAX_ACTIVE_RIVALRIES 个）。
 */
export function registerDynamicRivalry(
  game: GameState,
  input: {
    opponentId: string
    opponentName: string
    reason: Exclude<RivalryReason, 'classic'>
    seasonIndex: number
    label?: string
  },
): ClubRivalry | null {
  if (!isRivalryUnlocked(input.seasonIndex) || !input.opponentId || input.opponentId === 'player') return null
  if (!game.rivalries) game.rivalries = []
  const existing = game.rivalries.find((r) => r.opponentId === input.opponentId)
  if (existing) {
    existing.opponentName = input.opponentName || existing.opponentName
    existing.grudgeCount = (existing.grudgeCount ?? 1) + 1
    if (existing.heat < 3) {
      existing.heat = Math.min(3, existing.heat + 1) as RivalryHeat
    }
    if (existing.reason !== 'classic') {
      existing.reason = input.reason
      if (input.label) existing.label = input.label
    }
    return existing
  }
  const defaultLabel = input.label ?? (
    input.reason === 'title_race' ? '争冠宿敌战'
      : input.reason === 'cup_grudge' ? '杯赛复仇战'
        : '转会恩怨战'
  )
  const created: ClubRivalry = {
    opponentId: input.opponentId,
    opponentName: input.opponentName,
    label: defaultLabel,
    heat: 1,
    reason: input.reason,
    createdSeason: input.seasonIndex,
    wins: 0,
    draws: 0,
    losses: 0,
    grudgeCount: 1,
  }
  if (game.rivalries.length >= MAX_ACTIVE_RIVALRIES) {
    // 优先淘汰非经典且热度最低、最早创建的宿敌
    const candidates = game.rivalries
      .map((item, idx) => ({ item, idx }))
      .filter(({ item }) => item.reason !== 'classic')
      .sort((a, b) => a.item.heat - b.item.heat || a.item.createdSeason - b.item.createdSeason)
    if (!candidates.length) return null
    game.rivalries.splice(candidates[0].idx, 1)
  }
  game.rivalries.push(created)
  return created
}

/**
 * 正式比赛结束后，若为德比/宿敌对决，更新历史交锋战绩并返回该场德比信息。
 */
export function recordRivalryMatchResult(
  game: GameState,
  opponentId: string,
  opponentName: string,
  scored: number,
  conceded: number,
): DerbyMatchInfo | null {
  const info = resolveDerbyInfo(game, opponentId)
  if (!info) return null
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  if (!game.rivalries) game.rivalries = []
  let entry = game.rivalries.find((r) => r.opponentId === info.opponentId || r.opponentId === opponentId)
  if (!entry && info.isClassic) {
    entry = {
      opponentId: info.opponentId,
      opponentName: opponentName || info.opponentName,
      label: info.label,
      heat: info.heat,
      reason: 'classic',
      createdSeason: seasonIndex,
      wins: 0,
      draws: 0,
      losses: 0,
    }
    if (game.rivalries.length < MAX_ACTIVE_RIVALRIES) {
      game.rivalries.push(entry)
    }
  }
  if (entry) {
    if (scored > conceded) entry.wins += 1
    else if (scored < conceded) entry.losses += 1
    else entry.draws += 1
    info.record = { wins: entry.wins, draws: entry.draws, losses: entry.losses }
  }
  return info
}

/**
 * 赛季末判定「争冠死敌」：若玩家排名前 4，与同赛区前 4 且分差 <= 6 分的最近对手建立/升级宿敌关系。
 */
export function evaluateSeasonEndRivalries(game: GameState): ClubRivalry[] {
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  if (!isRivalryUnlocked(seasonIndex) || !game.season.finished) return []
  const table = game.season.table
  const myIdx = table.findIndex((r) => r.teamId === 'player')
  if (myIdx < 0 || myIdx >= 4) return []
  const myPts = table[myIdx].points
  const created: ClubRivalry[] = []
  for (let i = 0; i < Math.min(4, table.length); i += 1) {
    if (i === myIdx) continue
    const row = table[i]
    if (Math.abs(row.points - myPts) <= 6) {
      const oppRef = opponentClubRef(game, row.teamId)
      const rival = registerDynamicRivalry(game, {
        opponentId: oppRef.squadKey ?? row.teamId,
        opponentName: oppRef.name ?? row.teamId,
        reason: 'title_race',
        seasonIndex,
        label: '争冠宿敌战',
      })
      if (rival) created.push(rival)
      break
    }
  }
  return created
}
