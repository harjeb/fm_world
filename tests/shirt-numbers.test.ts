import { expect, it } from 'vitest'
import { ensureUniqueMatchNumbers, ensureUniqueShirtNumbers, normalizeTraceRosterNumbers, preserveShirtNumbers, setShirtNumbers } from '../src/game/shirt-numbers.ts'
import { createRandomPlayer } from '../src/game/data/random-players.ts'
import { createWorldGame } from '../src/game/world.ts'
import { joinRoster } from '../src/game/market.ts'
import { buildMatchTeam } from '../src/game/match/team.ts'
import { teamInputFromLineup } from '../src/game/match/setup.ts'
import { sliceTraceWindowMeta, type StoredTraceHeader } from '../server/match-trace-store.ts'

it('allows 0 and 99 and swaps atomically, rejecting invalid or duplicate numbers', () => {
  const game = createWorldGame(8077)
  const [a, b] = game.roster
  expect(game.roster.every(p => p.number >= 0 && p.number <= 99)).toBe(true)
  expect(new Set(game.roster.map(p => p.number)).size).toBe(game.roster.length)
  // Reserve these two values for the test, including when a generated roster already uses one.
  game.roster.forEach((player, i) => { player.number = i + 1 })
  const change = (first: unknown, second: unknown) => setShirtNumbers(game, [
    { playerId: a.id, number: first }, { playerId: b.id, number: second },
  ])
  expect(change(0, 99)).toEqual({ ok: true })
  expect(change(99, 0)).toEqual({ ok: true })
  for (const invalid of [-1, 100, 1.5, '0', NaN, null]) expect(change(1, invalid).ok).toBe(false)
  expect(change(0, 0)).toMatchObject({ ok: false, error: expect.stringContaining('0 重复') })
  expect(change(3, 0).ok).toBe(false)
  expect(setShirtNumbers(game, [{ playerId: 'other-club', number: 1 }]).ok).toBe(false)
  expect(setShirtNumbers(game, [{ playerId: a.id, number: 1 }, { playerId: a.id, number: 2 }]).ok).toBe(false)
  expect([a.number, b.number]).toEqual([99, 0])
})

it('repairs old allocations and assigns an unused number to signings without moving existing numbers', () => {
  const legacy = [0, 0, 100, 1, 99].map(number => ({ number }))
  expect(ensureUniqueShirtNumbers(legacy)).toBe(true)
  expect(legacy.map(p => p.number)).toEqual([0, 2, 3, 1, 99])
  expect(ensureUniqueShirtNumbers(legacy)).toBe(false)

  const game = createWorldGame(8078)
  const previous = structuredClone(game.roster)
  const newcomer = { ...structuredClone(game.roster[0]), id: 'new-signing' }
  joinRoster(game, newcomer)
  expect(game.roster.slice(0, -1).map(p => p.number)).toEqual(previous.map(p => p.number))
  expect(new Set(game.roster.map(p => p.number)).size).toBe(game.roster.length)

  const incoming = structuredClone(game.roster).reverse()
  incoming[0].number = previous[0].number
  incoming.at(-1)!.number = 100
  expect(preserveShirtNumbers(previous, incoming)).toBe(true)
  expect(incoming.at(-1)!.number).toBe(previous[0].number)
  expect(new Set(incoming.map(p => p.number)).size).toBe(incoming.length)
})

it('assigns valid unique 1–99 shirt numbers to random players and every AI club in a world', () => {
  const randoms = Array.from({ length: 12 }, (_, idx) => createRandomPlayer({ seed: 9000 + idx, position: idx === 0 ? 'GK' : 'CM', tier: 3, idPrefix: `c1-${idx + 1}` }))
  for (const player of randoms) {
    expect(Number.isInteger(player.number)).toBe(true)
    expect(player.number).toBeGreaterThanOrEqual(1)
    expect(player.number).toBeLessThanOrEqual(99)
  }

  const game = createWorldGame(8080)
  expect(game.aiTeams.length).toBeGreaterThan(0)
  for (const team of game.aiTeams) {
    const nums = team.players.map(p => p.number)
    expect(nums.every(n => Number.isInteger(n) && n >= 1 && n <= 99), `${team.name}: ${nums.join(',')}`).toBe(true)
    expect(new Set(nums).size, `${team.name} 存在重复球衣号`).toBe(team.players.length)
  }
})

it('deduplicates match teams and repairs legacy spectate traces with multiple 0s while preserving a single intentional 0', () => {
  const game = createWorldGame(8081)
  const ai = structuredClone(game.aiTeams[0]!)
  // 模拟历史 NaN→0 遗留数据与重号
  ai.players.forEach((p, idx) => { p.number = idx < 8 ? 0 : idx === 8 ? Number.NaN : 10 })
  const matchTeam = buildMatchTeam(teamInputFromLineup(ai.players, ai.lineup, { id: ai.id, name: ai.name, color: ai.color, accent: ai.accent }), 'away')
  const matchNums = [...matchTeam.players, ...matchTeam.bench].map(p => p.number)
  expect(matchNums.every(n => Number.isInteger(n) && n >= 1 && n <= 99)).toBe(true)
  expect(new Set(matchNums).size).toBe(matchNums.length)
  expect([...matchTeam.players, ...matchTeam.bench].every(p => p.stats.number === p.number)).toBe(true)

  // 真人球队主动设置的单个 0 号仍被保留
  const humanPlayers = [{ number: 0, stats: { number: 0 } }, { number: 10, stats: { number: 10 } }, { number: 10, stats: { number: 10 } }]
  expect(ensureUniqueMatchNumbers(humanPlayers)).toBe(true)
  expect(humanPlayers.map(p => p.number)).toEqual([0, 10, 1])
  expect(humanPlayers.map(p => p.stats.number)).toEqual([0, 10, 1])

  // 观战旧轨迹：主队仅 1 人 0 号保留，客队（AI）多人 0 号与重号全部去重为 1–99
  const legacyRoster = [
    { pid: 0, ti: 0 as const, slot: 0, role: 'GK', num: 0, name: 'H1', ref: 'home:1' },
    { pid: 1, ti: 0 as const, slot: 1, role: 'CB', num: 7, name: 'H2', ref: 'home:2' },
    { pid: 11, ti: 1 as const, slot: 0, role: 'GK', num: 0, name: 'A1', ref: 'away:1' },
    { pid: 12, ti: 1 as const, slot: 1, role: 'CB', num: 0, name: 'A2', ref: 'away:2' },
    { pid: 13, ti: 1 as const, slot: 2, role: 'CM', num: 0, name: 'A3', ref: 'away:3' },
    { pid: 14, ti: 1 as const, slot: 3, role: 'ST', num: 9, name: 'A4', ref: 'away:4' },
    { pid: 15, ti: 1 as const, slot: 4, role: 'ST', num: 9, name: 'A5', ref: 'away:5' },
  ]
  const normalized = normalizeTraceRosterNumbers(legacyRoster)
  expect(normalized.filter(p => p.ti === 0).map(p => p.num)).toEqual([0, 7])
  const awayNums = normalized.filter(p => p.ti === 1).map(p => p.num)
  expect(awayNums.every(n => n >= 1 && n <= 99)).toBe(true)
  expect(new Set(awayNums).size).toBe(awayNums.length)

  const header: StoredTraceHeader = {
    version: 1,
    rev: 'base',
    durationSeconds: 600,
    hz: 10,
    stride: 6,
    posScale: 100,
    chunkFrames: 200,
    frameCount: 10,
    pitch: { L: 105, W: 68, HL: 52.5, HW: 34, CIRCLE: 9.15, PEN_D: 16.5, PEN_W: 40.32, GOAL_HALF: 3.66 },
    roster: legacyRoster,
    lineupChanges: [{ frame: 0, slots: [0, 1, -1, -1, -1, -1, -1, -1, -1, -1, -1, 11, 12, 13, 14, 15, -1, -1, -1, -1, -1, -1] }],
    restarts: [],
    fx: [],
    log: [],
    commentary: [],
    shoutHistory: [[], []],
    checkpoints: [],
    chunks: [{ index: 0, startFrame: 0, endFrame: 9, startTime: 0, endTime: 1 }],
    chunkOffsets: [{ offset: 0, length: 1 }],
  }
  const sliced = sliceTraceWindowMeta(header, 1, false, false, 0.5, 5, 0.5)
  const slicedAway = sliced.roster.filter(p => p.ti === 1).map(p => p.num)
  expect(slicedAway.every(n => n >= 1 && n <= 99)).toBe(true)
  expect(new Set(slicedAway).size).toBe(slicedAway.length)
})
