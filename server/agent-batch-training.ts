import type { GameState } from '../src/game/types.ts'
import { runAutoTraining, setAutoTrainingConfig, startTrainingWithSupport } from '../src/game/actions.ts'
import { affordableRoundsForPlayer, cardDisplayCA, hasUnfinishedTrainingSession, resolveEffectiveBatchPoints, shouldAutoRecycleCard, type BatchPointsSetting, type BatchRoundResult } from '../src/game/batch-training.ts'
import { cardDisplayName, cardsOf, recyclePlayerCards } from '../src/game/cards.ts'
import { keepCandidate, TRAINING_POINT_TIERS } from '../src/game/training.ts'
import { isYouthTrainee } from '../src/game/youth.ts'
import { derivedRng } from '../src/game/rng.ts'

// 每轮含多场同步模拟，限制单次请求的总工作量。
const MAX_ROUNDS = 3

type Entry = { playerId: string; rounds: number; points: BatchPointsSetting; bookKeys?: string[]; targetCa?: number | null }
const fail = (error: string) => ({ ok: false as const, error })

export function recycleAgentCards(game: GameState, cardIds: string[]) {
  const result = recyclePlayerCards(game, cardIds)
  if (result.ok) {
    const ledger = game as GameState & { recycledCardIds?: string[] }
    ledger.recycledCardIds = [...new Set([...(ledger.recycledCardIds ?? []), ...cardIds])]
  }
  return result
}

export function runAgentBatchTraining(game: GameState, body: Record<string, unknown>, now: number) {
  const { players, recycleBelowCa } = body
  if (!Array.isArray(players) || players.length < 1 || players.length > MAX_ROUNDS) return fail(`players 必须包含 1–${MAX_ROUNDS} 名球员`)
  if (recycleBelowCa !== undefined && (typeof recycleBelowCa !== 'number' || !Number.isInteger(recycleBelowCa) || recycleBelowCa < 100 || recycleBelowCa > 2000)) {
    return fail('recycleBelowCa 必须是 100–2000 的整数')
  }
  const entries: Entry[] = []
  const ids = new Set<string>()
  for (const entry of players) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return fail('players 需要包含 { playerId, rounds?, points?, bookKeys?, targetCa? }')
    const { playerId, rounds = 1, points = 0, bookKeys, targetCa } = entry as Record<string, unknown>
    if (typeof playerId !== 'string' || !playerId || ids.has(playerId)) return fail('playerId 无效或重复')
    const player = game.roster.find(item => item.id === playerId)
    if (!player || isYouthTrainee(player)) return fail(`球员不在一线队或尚未正式提拔：${playerId}`)
    if (typeof rounds !== 'number' || !Number.isInteger(rounds) || rounds < 1 || rounds > MAX_ROUNDS) return fail(`rounds 必须是 1–${MAX_ROUNDS} 的整数`)
    if (!TRAINING_POINT_TIERS.some(tier => tier.points === points)) return fail('points 只能是 0、10、20 或 30')
    if (bookKeys !== undefined && (!Array.isArray(bookKeys) || bookKeys.some(key => typeof key !== 'string'))) return fail('bookKeys 必须是技能书 key 数组')
    if (targetCa !== undefined && targetCa !== null && (typeof targetCa !== 'number' || !Number.isFinite(targetCa) || targetCa < 0 || targetCa > 2000)) {
      return fail('targetCa 必须是 0–2000 的数字或 null')
    }
    entries.push({
      playerId,
      rounds,
      points: points as BatchPointsSetting,
      bookKeys: bookKeys as string[] | undefined,
      ...(targetCa !== undefined ? { targetCa: targetCa === null || targetCa === 0 ? null : Math.round(targetCa) } : {}),
    })
    ids.add(playerId)
  }
  if (entries.reduce((sum, entry) => sum + entry.rounds, 0) > MAX_ROUNDS) return fail(`每次批量请求最多培养 ${MAX_ROUNDS} 轮`)

  // 用副本执行，后续球员或事件处理失败时，已模拟的轮次和点数/回收账本不提交。
  const draft = structuredClone(game)
  const playersResult: { playerId: string; rounds: BatchRoundResult[]; skippedRounds: number }[] = []
  let completedRounds = 0
  for (const { playerId, rounds, points, bookKeys, targetCa } of entries) {
    const player = draft.roster.find(item => item.id === playerId)!
    if (targetCa !== undefined) {
      setAutoTrainingConfig(draft, playerId, { targetCa: targetCa === null ? undefined : targetCa })
    }
    const affordable = Math.min(rounds, affordableRoundsForPlayer(draft, player, now))
    const results: BatchRoundResult[] = []
    for (let round = 1; round <= affordable; round++) {
      const resuming = hasUnfinishedTrainingSession(draft, playerId)
      const pointsSpent = resuming ? 0 : resolveEffectiveBatchPoints(points, draft.trainingPoints ?? 0)
      if (!resuming) {
        const seed = derivedRng(draft.seed, 'agent-batch-training', playerId, now, draft.cardSeq ?? 0).nextUint32()
        const started = startTrainingWithSupport(draft, playerId, seed, bookKeys, pointsSpent, false, now)
        if (!started.ok) return fail(`${player.name}：${started.error ?? '无法开始培养'}`)
      }
      const run = runAutoTraining(draft, playerId, 160, { preferEquippedBooks: true, now, persist: false })
      if (!run.ok || !run.completed) return fail(`${player.name}：${run.error ?? '本轮培养未能完成'}`)
      const card = cardsOf(draft).find(item => item.id === draft.training[playerId]?.cardId)
      if (!card || !keepCandidate(draft, playerId).ok) return fail(`${player.name}：无法结算培养卡`)
      const autoRecycle = shouldAutoRecycleCard(draft, card, { enabled: recycleBelowCa !== undefined, maxCa: recycleBelowCa ?? 500 })
      const recycled = autoRecycle ? recycleAgentCards(draft, [card.id]) : undefined
      if (recycled && !recycled.ok) return fail(`${player.name}：${recycled.error ?? '无法回收培养卡'}`)
      results.push({ round, cardId: card.id, cardName: cardDisplayName(card), ca: cardDisplayCA(card), pointsSpent, recycled: !!recycled, recyclePoints: recycled?.points ?? 0 })
      completedRounds++
    }
    playersResult.push({ playerId, rounds: results, skippedRounds: rounds - affordable })
  }
  if (!completedRounds) return fail('所选球员当前精力不足，且没有进行中的培养')
  Object.assign(game, draft)
  return { ok: true as const, result: { players: playersResult, completedRounds, trainingPoints: game.trainingPoints ?? 0 } }
}
