import { expect, it } from 'vitest'
import { renderPitchArena } from '../src/ui/pitch-card-arena.ts'
import { advanceLesson, createLesson } from '../src/ui/pitch-card-tutorial.ts'

it('tracks possession, players and the score through a full lesson', () => {
  const lesson = createLesson()
  const render = () => renderPitchArena(lesson.match)
  expect(render()).toContain('data-ball-zone="1"')
  expect(render()).not.toContain('pc-deploy-zone')
  for (let i = 0; i < 3; i++) advanceLesson(lesson, i)
  expect(render()).toContain('对手持球')
  expect(render()).toContain('中场永动机')
  expect(render()).toContain('跑动工兵')
  advanceLesson(lesson, 3)
  advanceLesson(lesson, 4)
  expect(render()).toContain('我方持球')
  expect(render()).toContain('data-ball-zone="2"')
  advanceLesson(lesson, 5)
  expect(render()).toContain('比分 1 : 0')
  expect(render()).toContain('data-ball-zone="1"')
})

it('shows guard only for active defenders protecting their own goal', () => {
  const { match } = createLesson()
  const defender = { cardId: 'def_rookie', stamina: 2, maxStamina: 2, enteredTurn: 1 } as const
  match.sides[0].zones[0].push({ ...defender, uid: 1 })
  match.sides[1].zones[0].push({ ...defender, uid: 2 })
  match.sides[1].zones[2].push({ ...defender, uid: 3, locked: true })
  expect(renderPitchArena(match).match(/协\+1/g)).toHaveLength(1)
})

it('keeps automatic placement, manual deployment and substitutions distinct', () => {
  const { match } = createLesson()
  match.sides[0].ownerName = '<club>'
  const board = renderPitchArena(match)
  expect(board).toContain('&lt;club&gt;')
  expect(board).not.toContain('pc-deploy-zone')
  expect(renderPitchArena(match, { deploying: true }).match(/pc-deploy-zone/g)).toHaveLength(3)
  const player = { cardId: 'mid_runner', stamina: 1, maxStamina: 2, enteredTurn: 1 } as const
  match.sides[0].zones[0].push({ ...player, uid: 1 })
  match.sides[0].zones[1].push({ ...player, uid: 2 }, { ...player, uid: 3 })
  const sub = renderPitchArena(match, { subZone: 1 })
  expect(sub.match(/pc-sub-victim/g)).toHaveLength(2)
  expect(sub).not.toContain('data-uid="1"')
})
