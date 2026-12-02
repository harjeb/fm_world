import { legendTierOf } from '../src/game/data/legend-teams.ts'
import { recordLegendResult } from '../src/game/pve.ts'
import type { ActiveMatchSave, GameState, MatchRecord, PveLegendRecord } from '../src/game/types.ts'

function legendMatchId(active: ActiveMatchSave): string {
  return `m-${active.context.recordKey ?? active.context.seed}-C`
}

function legendScore(record: MatchRecord, active: ActiveMatchSave) {
  return active.context.homeAway === 'home'
    ? { goals: record.score?.home, conceded: record.score?.away }
    : { goals: record.score?.away, conceded: record.score?.home }
}

function matchesLegendResult(record: MatchRecord, active: ActiveMatchSave): boolean {
  const { context } = active
  const home = context.homeAway === 'home'
  const { goals, conceded } = legendScore(record, active)
  return record.id === legendMatchId(active) && record.seed === context.seed &&
    record.createdAt === active.startedAt && record.isLeague === false && !record.shootout &&
    record.opponentId === context.opponentId &&
    record.homeId === (home ? 'player' : context.opponentId) &&
    record.awayId === (home ? context.opponentId : 'player') &&
    Number.isSafeInteger(goals) && goals >= 0 && Number.isSafeInteger(conceded) && conceded >= 0 &&
    record.result === (goals > conceded ? 'win' : goals === conceded ? 'draw' : 'loss')
}

/** 客户端可保存比赛过程；开赛身份和完赛战报必须匹配服务端记录。 */
export function validateLegendSave(previous: GameState, incoming: GameState): string | undefined {
  const before = previous.activeMatch?.context?.mode === 'legend' ? previous.activeMatch : undefined
  const after = incoming.activeMatch?.context?.mode === 'legend' ? incoming.activeMatch : undefined
  if (after && (!before || after.startedAt !== before.startedAt || after.context.isLeague || after.context.seed !== before.context.seed ||
      after.context.opponentId !== before.context.opponentId || after.context.recordKey !== before.context.recordKey ||
      after.context.homeAway !== before.context.homeAway)) {
    return '存档已在另一设备更新：传奇挑战必须通过服务器开始，请刷新页面后重试'
  }
  if (incoming.challengeHistory != null && !Array.isArray(incoming.challengeHistory)) return '无效的挑战战报'
  const oldIds = new Set((previous.challengeHistory ?? []).filter(record => record?.mode === 'legend').map(record => record.id))
  let finished = false
  for (const record of incoming.challengeHistory ?? []) {
    if (record?.mode !== 'legend' || record.detailDeferred || oldIds.has(record.id)) continue
    if (!before || after || finished || !matchesLegendResult(record, before)) {
      return '存档已在另一设备更新：传奇战报与服务器正在进行的比赛不一致，请刷新页面'
    }
    finished = true
  }
  return undefined
}

/** 传奇战绩从已保存的战绩和本次完赛战报结算，兼容未上传完整 PvE 字段的旧客户端。 */
export function preserveLegendProgress(previous: GameState, incoming: GameState): boolean {
  const saved = previous.pve?.legends ?? {}
  const legends = { ...saved }
  const active = previous.activeMatch
  if (active?.context?.mode === 'legend' && incoming.activeMatch?.context?.mode !== 'legend') {
    const matchId = legendMatchId(active)
    const id = active.context.opponentId.replace(/^legend-/, '')
    const record = (incoming.challengeHistory ?? []).find(item => item?.id === matchId && item.mode === 'legend' &&
      !item.detailDeferred && matchesLegendResult(item, active))
    if (record && legendTierOf(id) && !(previous.challengeHistory ?? []).some(item => item?.id === matchId)) {
      const { goals, conceded } = legendScore(record, active)
      legends[id] = recordLegendResult(saved[id], record.result, goals, conceded)
    }
  }
  const uploaded = incoming.pve?.legends ?? {}
  const fields = ['played', 'won', 'drawn', 'lost', 'goals', 'conceded'] as const satisfies readonly (keyof PveLegendRecord)[]
  const changed = Object.keys(uploaded).length !== Object.keys(legends).length ||
    Object.entries(legends).some(([id, row]) => fields.some(field => uploaded[id]?.[field] !== row?.[field]))
  incoming.pve = {
    ...(incoming.pve ?? structuredClone(previous.pve) ?? { peak: { cleared: 0, history: [] }, cups: {}, trophies: [] }),
    legends,
  }
  return changed
}

/** 旧页面和客户端存档不能清空或改写服务器的传奇挑战现实日次数与比赛序号。 */
export function preserveLegendAttempts(previous: GameState, incoming: GameState): void {
  const source = previous.pve
  const target = incoming.pve
  if (!target) return
  if (source?.legendDailyAttempts) target.legendDailyAttempts = { ...source.legendDailyAttempts }
  else delete target.legendDailyAttempts
  if (source?.legendAttemptCounter !== undefined) target.legendAttemptCounter = source.legendAttemptCounter
  else delete target.legendAttemptCounter
}
