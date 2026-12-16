import { describe, expect, it } from 'vitest'
import { advanceLesson, createLesson, lessonSteps } from '../src/ui/pitch-card-tutorial.ts'
import { planDeployment } from '../src/ui/pitch-card-deployment.ts'

it('deploys by position unless a manual zone is specified and never replaces automatically', () => {
  const me = createLesson().match.sides[0]
  expect(planDeployment(me, 0)).toEqual({ type: 'play_card', handIndex: 0, zone: 1 })
  expect(planDeployment(me, 1)).toMatchObject({ zone: 2 })
  expect(planDeployment(me, 2)).toMatchObject({ zone: 0 })
  expect(planDeployment(me, 0, 0)).toMatchObject({ zone: 0 })
  const p = { cardId: 'mid_runner', stamina: 1, maxStamina: 2, enteredTurn: 1 } as const
  me.zones[1].push({ ...p, uid: 1 }, { ...p, uid: 2 })
  expect(planDeployment(me, 0)).toEqual({ type: 'substitute', zone: 1 })
  me.zones[0].push({ ...p, uid: 3 }, { ...p, uid: 4 })
  me.zones[2].push({ ...p, uid: 5 })
  expect(planDeployment(me, 1)).toEqual({ type: 'substitute', zone: 2 })
})

describe('Pitch Cards beginner lesson', () => {
  it('teaches deployment, losing possession and scoring through legal moves', () => {
    const lesson = createLesson()
    const { match } = lesson
    const me = match.sides[0]
    const next = () => expect(advanceLesson(lesson, lesson.step)).toBeUndefined()
    expect(me.ap).toBe(2)
    next()
    expect(me.ap).toBe(1)
    expect(me.zones[1][0].cardId).toBe('mid_dynamo')
    next()
    expect(me.zones[2][0].cardId).toBe('fwd_winger')
    expect(me.ap).toBe(0)
    next()
    expect([match.round, match.activeSide, match.ballOwner, me.ap]).toEqual([2, 0, 1, 3])
    next()
    expect(match.ballOwner).toBe(0)
    next()
    expect(match.ballZone).toBe(2)
    next()
    expect([me.score, me.ap, match.ballOwner]).toEqual([1, 0, 1])
    expect(lesson.step).toBe(lessonSteps.length)
    next()
    expect(me.score).toBe(1)
  })

  it('ignores stale clicks and starts every replay with independent state', () => {
    const lesson = createLesson()
    advanceLesson(lesson, 0)
    advanceLesson(lesson, 0)
    advanceLesson(lesson, 5)
    expect(lesson.step).toBe(1)
    expect(createLesson().step).toBe(0)
    expect(createLesson().match.sides[0]).not.toBe(lesson.match.sides[0])
  })
})
