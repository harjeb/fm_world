import type { GameState, TrainingSession } from './types.ts'
import type { BatchRecycleRule } from './batch-training.ts'

const KEY = 'fm-training-checkpoint-v1'
const SETTLEMENT_KEY = 'fm-training-settlement-v1'

export type PendingTrainingSettlement = {
  playerId: string
  session: Pick<TrainingSession, 'playerId' | 'seed' | 'startedAt' | 'action' | 'completed'>
  cardId: string
  recycleRule: BatchRecycleRule
  requestId: string
}

function settlementKey(game: GameState, userId: string): string {
  const clubId = game.world?.clubs.find(club => club.id === 'player')?.squadKey ?? 'player'
  return `${SETTLEMENT_KEY}:${JSON.stringify([userId, clubId, game.season.index])}`
}

export function writePendingTrainingSettlement(game: GameState, userId: string, pending: PendingTrainingSettlement): void {
  try { storage()?.setItem(settlementKey(game, userId), JSON.stringify(pending)) } catch { /* 储存不可用时仍可在当前页面继续。 */ }
}

export function readPendingTrainingSettlement(game: GameState, userId: string): PendingTrainingSettlement | null {
  try {
    const raw = storage()?.getItem(settlementKey(game, userId))
    if (!raw) return null
    const pending = JSON.parse(raw) as PendingTrainingSettlement
    return pending.playerId && pending.session?.playerId === pending.playerId && pending.session.completed === true &&
      Number.isSafeInteger(pending.session.seed) && Number.isFinite(pending.session.startedAt) &&
      pending.cardId && pending.requestId && pending.recycleRule ? pending : null
  } catch { return null }
}

export function clearPendingTrainingSettlement(game: GameState, userId: string, requestId: string): void {
  try {
    if (readPendingTrainingSettlement(game, userId)?.requestId === requestId) storage()?.removeItem(settlementKey(game, userId))
  } catch { /* Ignore unavailable storage. */ }
}

type TrainingCheckpoint = {
  userId: string
  clubId: string
  playerId: string
  seed: number
  startedAt: number
  action: number
  at: number
  session: TrainingSession
}

function storage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

export function writeTrainingCheckpoint(game: GameState, userId: string | undefined, session: TrainingSession | undefined): void {
  if (!userId || !session || session.completed) return
  const clubId = game.world?.clubs.find((club) => club.id === 'player')?.squadKey ?? 'player'
  const checkpoint: TrainingCheckpoint = {
    userId, clubId, playerId: session.playerId, seed: session.seed, startedAt: session.startedAt,
    action: session.action, at: Date.now(), session,
  }
  try { storage()?.setItem(KEY, JSON.stringify(checkpoint)) } catch { /* 隐私模式忽略 */ }
}

export function clearTrainingCheckpoint(playerId?: string): void {
  const store = storage()
  if (!store) return
  try {
    if (!playerId) { store.removeItem(KEY); return }
    const raw = store.getItem(KEY)
    if (!raw) return
    const checkpoint = JSON.parse(raw) as TrainingCheckpoint
    if (checkpoint.playerId === playerId) store.removeItem(KEY)
  } catch { /* 忽略损坏检查点 */ }
}

/** 刷新后只恢复同一账号、同一俱乐部、同一训练会话且服务器进度更旧的检查点。 */
export function applyTrainingCheckpoint(game: GameState, userId: string | undefined): boolean {
  if (!userId) return false
  const store = storage()
  if (!store) return false
  try {
    const raw = store.getItem(KEY)
    if (!raw) return false
    const checkpoint = JSON.parse(raw) as TrainingCheckpoint
    const clubId = game.world?.clubs.find((club) => club.id === 'player')?.squadKey ?? 'player'
    if (checkpoint.userId !== userId || checkpoint.clubId !== clubId) return false
    const server = game.training?.[checkpoint.playerId]
    if (!server || server.completed || server.seed !== checkpoint.seed || server.startedAt !== checkpoint.startedAt) return false
    if (server.action > checkpoint.action || checkpoint.session.completed) return false
    game.training[checkpoint.playerId] = checkpoint.session
    return true
  } catch {
    return false
  }
}
