import { afterEach, expect, it, vi } from 'vitest'
import { createRevealTimer } from '../src/ui/pitch-card-countdown.ts'
import { renderPitchArena } from '../src/ui/pitch-card-arena.ts'
import { createLesson } from '../src/ui/pitch-card-tutorial.ts'

afterEach(() => { vi.useRealTimers() })

it('only arms automatic flips when no card is playable', () => {
  const match = createLesson()
  expect(renderPitchArena(match, null)).not.toContain('data-auto-reveal')
  match.sides[0].hand.shift()
  expect(renderPitchArena(match, null)).toContain('data-auto-reveal')
  match.sides[0].ap = 0
  expect(renderPitchArena(match, null)).toContain('3s')
})

it('waits three seconds across re-renders, cancels on undo and does not double submit', () => {
  vi.useFakeTimers()
  const click = vi.fn()
  let autoReveal: string | undefined = 'a:2:1'
  let blocked = false
  const timer = createRevealTimer(() => ({ dataset: { autoReveal }, click, querySelector: () => null }) as unknown as HTMLButtonElement, () => blocked)
  timer.sync()
  vi.advanceTimersByTime(2600)
  expect(click).not.toHaveBeenCalled()
  autoReveal = undefined
  timer.sync()
  vi.advanceTimersByTime(4000)
  expect(click).not.toHaveBeenCalled()
  autoReveal = 'a:2:1'
  timer.sync()
  blocked = true
  vi.advanceTimersByTime(4000)
  blocked = false
  vi.advanceTimersByTime(2300)
  timer.sync()
  vi.advanceTimersByTime(699)
  expect(click).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(click).toHaveBeenCalledOnce()
  timer.sync()
  vi.advanceTimersByTime(4000)
  expect(click).toHaveBeenCalledOnce()
  timer.stop()
})
