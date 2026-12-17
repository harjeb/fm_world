import { expect, it } from 'vitest'
import { coachHint, createLesson } from '../src/ui/pitch-card-tutorial.ts'
import { applyPitchCardMove, moveStamp } from '../src/game/events/pitch-cards/index.ts'
import { renderReveals } from '../src/ui/pitch-card-plays.ts'

it('uses real reveal rules without carrying tutorial state to the next session', () => {
  const m = createLesson()
  expect(coachHint(m, null)).toContain('跑动工兵')
  expect(applyPitchCardMove(m, 0, { ...moveStamp(m), type: 'play_card', handIndex: 0, zone: 0 }).ok).toBe(true)
  expect(coachHint(m, null)).toContain('同时翻牌')
  expect(applyPitchCardMove(m, 0, { ...moveStamp(m), type: 'end_turn' }).ok).toBe(true)
  expect(renderReveals(m)).toContain('青训前锋')
  expect(coachHint(m, null)).toContain('贴地斩')
  expect(createLesson().round).toBe(1)
})
