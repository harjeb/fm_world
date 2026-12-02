import { expect, it } from 'vitest'
import { ensureUniqueShirtNumbers, preserveShirtNumbers, setShirtNumbers } from '../src/game/shirt-numbers.ts'
import { createWorldGame } from '../src/game/world.ts'
import { joinRoster } from '../src/game/market.ts'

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
