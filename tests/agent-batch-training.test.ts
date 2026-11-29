import { describe, expect, it } from 'vitest'
import { applyAgentAction } from '../server/agent.ts'
import { startTraining } from '../src/game/actions.ts'
import { basicSkillsFor } from '../src/game/data/skills.ts'
import { bookKey, bookLearnChance, MATCH_BOOK_EVENT_ID } from '../src/game/legend-learning.ts'
import { derivedRng } from '../src/game/rng.ts'
import { createInitialGame } from '../src/game/state.ts'
import { trainingActionsTotal } from '../src/game/training.ts'
import type { LegendBook } from '../src/game/types.ts'

const now = Date.UTC(2026, 10, 18, 1)

function pendingBookRound() {
  const game = createInitialGame(2028)
  const [player, other] = game.roster.filter(item => item.positions.GK === 0)
  player.energyAt = other.energyAt = now
  const book: LegendBook = { id: 'lg_drill_master', tier: 'rainbow' }
  game.legendBooks = [book]
  game.trainingPoints = 20
  expect(startTraining(game, player.id, 1, [bookKey(book)], 10, false, now).ok).toBe(true)
  const session = game.training[player.id]
  session.action = trainingActionsTotal(session)
  session.candidate.skills = []
  session.candidate.skillTiers = {}
  session.candidate.attrs.teamwork = 11.5
  session.pendingEventId = MATCH_BOOK_EVENT_ID
  session.pendingEventAction = session.action
  session.pendingSkillChoices = [{ source: 'basic', id: basicSkillsFor(session.candidate)[0] }, { source: 'book', ...book }]
  const chance = bookLearnChance(session.candidate, book)
  expect(chance).toBeLessThan(0.5) // 不优先选书就会学基础技能。
  while (derivedRng(session.seed, 'event-outcome', player.id, MATCH_BOOK_EVENT_ID, bookKey(book), session.action).float() >= chance) session.seed++
  return { game, player, other, book }
}

describe('Agent 批量培养', () => {
  it('接续原轮、不重复扣费，优先学习低成功率的装备书，并跳过缺少精力的球员', () => {
    const { game, player, other, book } = pendingBookRound()
    player.energy = 0 // Agent 仍可接续已扣过精力的旧轮，不受页面新批量确认流程影响。
    const energy = player.energy
    other.energy = 0
    other.energyAt = now
    const outcome = applyAgentAction(game, { action: 'run_batch_training', players: [{ playerId: player.id, points: 30, bookKeys: [] }, { playerId: other.id }] }, now)
    expect(outcome.ok, outcome.error).toBe(true)
    expect(outcome.result).toMatchObject({ completedRounds: 1, trainingPoints: 10, players: [
      { playerId: player.id, skippedRounds: 0, rounds: [{ pointsSpent: 0, recycled: false }] },
      { playerId: other.id, skippedRounds: 1, rounds: [] },
    ] })
    expect(game.roster.find(item => item.id === player.id)?.energy).toBe(energy)
    expect(game.cards?.at(-1)).toMatchObject({ playerId: player.id, skills: [book.id] })
    expect(game.legendBooks).toEqual([book])
    expect(game.training[player.id]).toBeUndefined()
  })

  it('只回收本次结算的新卡，失败时不提交之前的轮次和回收账本', () => {
    const { game, player, other } = pendingBookRound()
    const previous = structuredClone(game)
    const body = { action: 'run_batch_training', players: [{ playerId: player.id }, { playerId: other.id, bookKeys: ['invalid:gold'] }], recycleBelowCa: 2000 }
    expect(applyAgentAction(game, body, now)).toMatchObject({ ok: false, error: expect.stringContaining('库存') })
    expect(game).toEqual(previous)
    const outcome = applyAgentAction(game, { ...body, players: body.players.slice(0, 1) }, now)
    expect(outcome.ok, outcome.error).toBe(true)
    const [cardId] = (game as typeof game & { recycledCardIds: string[] }).recycledCardIds
    expect(outcome.result).toMatchObject({ players: [{ rounds: [{ cardId, recycled: true, recyclePoints: expect.any(Number) }] }] })
    expect(game.cards).toEqual(previous.cards)
    expect(game.trainingPoints).toBeGreaterThan(previous.trainingPoints!)
  })
})
