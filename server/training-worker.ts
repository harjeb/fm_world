import { runAutoTraining } from '../src/game/actions.ts'
import { addTrainedCard } from '../src/game/cards.ts'
import type { GameState } from '../src/game/types.ts'
import { runAgentBatchTraining } from './agent-batch-training.ts'
import type {
  TrainingBatchWorkerResult,
  TrainingSettleWorkerResult,
  TrainingWorkerRequest,
  TrainingWorkerResponse,
} from './training-pool.ts'

function handleSettleRound(game: GameState, playerId: string, now: number): TrainingSettleWorkerResult {
  const result = runAutoTraining(game, playerId, 160, { preferEquippedBooks: true, now, persist: false })
  const finished = game.training[playerId]
  if (!result.ok || !result.completed || !finished?.completed) {
    return { ok: false, error: result.error ?? '服务器无法确认培养结果，请同步后重试。' }
  }
  const serverCard = addTrainedCard(game, finished)
  return {
    ok: true,
    card: serverCard,
    cardSeq: game.cardSeq ?? 0,
    chemistry: game.chemistry,
    trainingAutoByPlayer: game.trainingAutoByPlayer,
  }
}

function handleBatchTraining(game: GameState, body: Record<string, unknown>, now: number): TrainingBatchWorkerResult {
  const outcome = runAgentBatchTraining(game, body, now)
  if (!outcome.ok) return { outcome }
  const internal = game as GameState & { recycledCardIds?: string[] }
  return {
    outcome,
    rosterEnergy: game.roster.map((player) => ({
      id: player.id,
      ...(player.energy !== undefined ? { energy: player.energy } : {}),
      ...(player.energyAt !== undefined ? { energyAt: player.energyAt } : {}),
    })),
    training: game.training,
    candidates: game.candidates,
    cards: game.cards,
    cardSeq: game.cardSeq,
    recycledCardIds: internal.recycledCardIds,
    trainingPoints: game.trainingPoints,
    trainingBooksByPlayer: game.trainingBooksByPlayer,
    trainingAutoByPlayer: game.trainingAutoByPlayer,
    chemistry: game.chemistry,
    coachBond: game.coachBond,
  }
}

process.on('message', async (msg: TrainingWorkerRequest) => {
  try {
    if (msg.kind === 'tour') {
      const { simulateTour } = await import('../src/game/tours.ts')
      const tours = await simulateTour(msg.game, msg.action, msg.at)
      process.send?.({ id: msg.id, ok: true, tours } satisfies TrainingWorkerResponse)
      return
    }
    if (msg.kind === 'settle-round') {
      const reply: TrainingWorkerResponse = {
        id: msg.id,
        ok: true,
        settle: handleSettleRound(msg.game, msg.playerId, msg.now),
      }
      process.send?.(reply)
      return
    }
    if (msg.kind === 'batch-training') {
      const reply: TrainingWorkerResponse = {
        id: msg.id,
        ok: true,
        batch: handleBatchTraining(msg.game, msg.body, msg.now),
      }
      process.send?.(reply)
      return
    }
    process.send?.({ id: (msg as { id: number }).id, ok: false, error: '未知训练计算任务类型' } satisfies TrainingWorkerResponse)
  } catch (error) {
    process.send?.({
      id: msg.id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    } satisfies TrainingWorkerResponse)
  }
})

process.on('disconnect', () => process.exit(0))
