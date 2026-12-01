import { describe, expect, it, vi } from 'vitest'
import { HistoryPlayerStats, hasColdStats } from '../server/history-player-stats.ts'
import { hydrateMatchRecord, packAccountGame, unpackAccountGame } from '../server/account-parts.ts'
import type { GameState, MatchRecord } from '../src/game/types.ts'

const record = (id: string, goals: number): MatchRecord => ({
  id, isLeague: true, detailDeferred: true, playerStats: [{ playerId: 'home:p', side: 'home', goals }],
} as MatchRecord)

describe('SQLite 逐人统计引用', () => {
  it('恢复和普通保存不解码逐人统计，未提交/命中热缓存不查库；不跨场串数据', () => {
    const db = new Map<string, string>()
    const read = vi.fn((hash: string) => db.get(hash)!)
    const loader = new HistoryPlayerStats(read)
    const game = { shared: true, world: { divisions: [] }, aiTeams: [],
      matchHistory: [record('a', 2), record('b', 1)], challengeHistory: [],
    } as unknown as GameState
    const packed = packAccountGame(game, true, loader)
    expect(hasColdStats(game.matchHistory[0])).toBe(true)
    expect(game.matchHistory[0].playerStats[0].goals).toBe(2)
    expect(read).not.toHaveBeenCalled()
    for (const part of packed.parts) if (part.json !== null) db.set(part.hash, part.json)
    const fresh = new HistoryPlayerStats(read)
    const parts = packed.parts.map(p => ({ ...p, json: p.slot.startsWith('stats/') ? '' : p.json! }))
    const restored = unpackAccountGame(packed.json, parts, undefined, undefined, fresh)
    const again = packAccountGame(restored, true, fresh)
    expect(again.parts.filter(p => p.slot.startsWith('stats/')).map(p => p.json)).toEqual([null, null])
    expect(read).not.toHaveBeenCalled()
    const [a,b] = restored.matchHistory
    expect(a.playerStats[0].goals).toBe(2)
    expect(a.playerStats).toBe(a.playerStats)
    expect(read).toHaveBeenCalledTimes(1)
    expect(hydrateMatchRecord(b, '{"playerStats":[]}').playerStats).toEqual([])
    expect(read).toHaveBeenCalledTimes(1)
    expect(b.playerStats[0].goals).toBe(1)
    expect(read).toHaveBeenCalledTimes(2)
    a.playerStats = b.playerStats.map(row => ({ ...row, goals: 5 }))
    expect(hasColdStats(a)).toBe(false)
    expect(b.playerStats[0].goals).toBe(1)
    expect(packAccountGame(restored, true, fresh).parts.find(p => p.slot === 'stats/matchHistory/0')?.json).toContain('"goals":5')
    // 非 compact 模式及离线回退工具读取完整投影，而不是空数组。
    expect(unpackAccountGame(packed.json, packed.parts.map(p => ({ ...p, json: p.json! }))).matchHistory[0].playerStats[0].goals).toBe(2)
  })

  it('超出缓存预算仍按需可读，不永久持有大数组', () => {
    const read = vi.fn(() => '[{"goals":3}]')
    const loader = new HistoryPlayerStats(read, 1)
    const match = record('a', 0)
    loader.bind(match, { hash: 'test' })
    expect(match.playerStats[0].goals).toBe(3)
    expect(match.playerStats[0].goals).toBe(3)
    expect(read).toHaveBeenCalledTimes(2)
  })
})
