import { afterEach, describe, expect, it, vi } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { startTrainingWithSupport } from '../src/game/actions.ts'
import { applyTrainingCheckpoint, clearTrainingCheckpoint, writeTrainingCheckpoint } from '../src/game/training-checkpoint.ts'

const store = new Map<string, string>()
afterEach(() => { store.clear(); vi.unstubAllGlobals() })

describe('联机训练刷新检查点', () => {
  it('只恢复同一账号、同一俱乐部、同一训练会话且服务器更旧的进度', () => {
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) })
    const game = createInitialGame(71)
    const playerId = game.roster[0].id
    expect(startTrainingWithSupport(game, playerId, 900, [], 0, false).ok).toBe(true)
    const session = structuredClone(game.training[playerId])
    session.action = 17
    game.training[playerId] = session

    const server = createInitialGame(71)
    expect(startTrainingWithSupport(server, playerId, 900, [], 0, false).ok).toBe(true)
    server.training[playerId].startedAt = session.startedAt
    writeTrainingCheckpoint(game, 'u1', session)
    expect(applyTrainingCheckpoint(server, 'u1')).toBe(true)
    expect(server.training[playerId].action).toBe(17)
    expect(applyTrainingCheckpoint(server, 'u2')).toBe(false)
    expect(applyTrainingCheckpoint(createInitialGame(71), 'u1')).toBe(false)

    clearTrainingCheckpoint(playerId)
    expect(applyTrainingCheckpoint(createInitialGame(71), 'u1')).toBe(false)
  })
})

it('旧档 cardSeq 会按库存和已回收卡号的最大值恢复', async () => {
  const { repairCardSeq } = await import('../src/game/cards.ts')
  const game = { cards: [{ id: 'card-9' }], cardSeq: 1, recycledCardIds: ['card-12'] } as unknown as Parameters<typeof repairCardSeq>[0]
  expect(repairCardSeq(game)).toBe(true)
  expect(game.cardSeq).toBe(12)
  expect(repairCardSeq(game)).toBe(false)
})
