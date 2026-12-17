import { it, expect } from 'vitest'
import { createLesson } from '../src/ui/pitch-card-tutorial.ts'
import { applyPitchCardMove, lanePower, moveStamp, type PitchCardSideState } from '../src/game/events/pitch-cards/index.ts'

it('uses lane majority before total, then allows a draw', () => {
  const finish = (enemy: PitchCardSideState['zones']) => {
    const m = createLesson()
    m.round = 6
    m.sides[0].zones = [['mid_runner'], ['mid_runner'], []]
    m.sides[1].zones = enemy
    m.sides[1].hand = []
    applyPitchCardMove(m, 0, { ...moveStamp(m), type: 'end_turn' })
    return m
  }
  expect(finish([[], [], ['fwd_goat']])).toMatchObject({ winner: 0, winReason: 'lanes' })
  expect(finish([[], ['mid_runner'], ['fwd_goat']])).toMatchObject({ winner: 1, winReason: 'total' })
  expect(finish([[], ['mid_runner'], ['mid_runner']]).winReason).toBe('draw')
})

it('stacks pressure, clamps at zero and respects keeper protection', () => {
  expect(lanePower(['mid_runner'], ['act_tackle','act_tackle'], 0)).toBe(0)
  const lane = ['gk_steady', 'mid_runner'] as const
  expect(lanePower([...lane], ['act_tackle'], 0)).toBe(lanePower([...lane], [], 0))
  expect(lanePower(['def_fullback'], [], 2)).toBe(lanePower(['def_fullback'], [], 1) + 2)
  expect(lanePower(['mid_runner','sh_encourage'], [], 1)).toBe(4)
})
