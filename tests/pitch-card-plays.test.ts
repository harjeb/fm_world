import { expect, it } from 'vitest'
import { applyPitchCardMove, startTurn } from '../src/game/events/pitch-cards/engine.ts'
import { advanceLesson, createLesson } from '../src/ui/pitch-card-tutorial.ts'
import { runPitchCardAiTurn } from '../src/game/events/pitch-cards/ai.ts'
import { captureTackle, describeOurTackle, describeOpponentPlay, recoverOpponentPlays } from '../src/ui/pitch-card-plays.ts'

it('announces our tutorial press with the passive bonus and the actual contest', () => {
  const lesson = createLesson()
  for (let i = 0; i < 3; i++) advanceLesson(lesson, i)
  const tackle = captureTackle(lesson.match, { type: 'base_steal' })!
  advanceLesson(lesson, 3)
  expect(describeOurTackle(tackle, lesson.match)).toMatchObject({
    name: '基础逼抢', type: '中场永动机 · 逼抢 +1', result: '中场抢断成功 4 > 2 · 我方持球', turnover: true,
  })
})

it.each([
  ['act_tackle', '凶狠抢断', '中场抢断成功 4 > 2 · 我方持球'],
  ['act_intercept', '断球快反', '中场抢断成功 3 > 2 · 快攻至敌方后场'],
  ['act_press_trap', '反击号角', '中场抢断成功 4 > 2 · 快攻至敌方后场'],
] as const)('retains %s after payment and stamina depletion', (id, name, result) => {
  const { match } = createLesson()
  match.round = 2
  match.ballOwner = 1
  match.sides[0].hand = [id]
  for (const side of match.sides) {
    side.zones[1].push({ cardId: 'mid_runner', uid: side.side + 1, stamina: 1, maxStamina: 2, enteredTurn: 1 })
  }
  const move = { type: 'play_card', handIndex: 0 } as const
  const tackle = captureTackle(match, move)!
  expect(applyPitchCardMove(match, 0, move).ok).toBe(true)
  expect(describeOurTackle(tackle, match)).toMatchObject({ name, result, turnover: true })
})

it('shows a failed press on a tie and ignores other moves', () => {
  const { match } = createLesson()
  match.ballOwner = 1
  for (const side of match.sides) {
    side.zones[1].push({ cardId: 'mid_runner', uid: side.side + 1, stamina: 2, maxStamina: 2, enteredTurn: 1 })
  }
  expect(captureTackle(match, { type: 'play_card', handIndex: 0 })).toBeUndefined()
  const tackle = captureTackle(match, { type: 'base_steal' })!
  expect(applyPitchCardMove(match, 0, { type: 'base_steal' }).ok).toBe(true)
  expect(describeOurTackle(tackle, match)).toMatchObject({ result: '中场逼抢未果 2 ≤ 2 · 对手持球', turnover: false })
})

it('keeps the exact card name and outcome when a whole opponent turn resolves at once', () => {
  const lesson = createLesson()
  for (let i = 0; i < 3; i++) advanceLesson(lesson, i)
  const plays = lesson.match.opponentPlays!
  expect(plays.map(p => p.action)).toEqual(['mid_runner', 'act_tackle'])
  expect(describeOpponentPlay(plays[1])).toMatchObject({ name: '凶狠抢断', result: '中场抢断成功 · 对手持球', turnover: true })
  advanceLesson(lesson, 3)
  expect(lesson.match.ballOwner).toBe(0)
  expect(plays[1].owner).toBe(1)
  startTurn(lesson.match, 1)
  expect(lesson.match.opponentPlays).toEqual([])
})

it('only recovers a legacy response when the simulated turn matches the actual result', () => {
  const { match } = createLesson()
  const response = structuredClone(match)
  applyPitchCardMove(response, 0, { type: 'end_turn' })
  runPitchCardAiTurn(response, 1)
  const expected = response.opponentPlays
  expect(expected?.length).toBeGreaterThan(0)
  delete response.opponentPlays
  expect(recoverOpponentPlays(match, response)).toEqual(expected)
  expect(match).toEqual(createLesson().match)
  response.ballOwner = response.ballOwner === 1 ? 0 : 1
  expect(recoverOpponentPlays(match, response)).toEqual([])
})

it('skips illegal moves and distinguishes a failed tackle from a change of possession', () => {
  const { match } = createLesson()
  applyPitchCardMove(match, 0, { type: 'play_card', handIndex: 0, zone: 1 })
  applyPitchCardMove(match, 0, { type: 'end_turn' })
  expect(applyPitchCardMove(match, 1, { type: 'base_steal' }).ok).toBe(false)
  applyPitchCardMove(match, 1, { type: 'play_card', handIndex: 0, zone: 1 })
  applyPitchCardMove(match, 1, { type: 'base_steal' })
  expect(match.opponentPlays).toHaveLength(2)
  expect(describeOpponentPlay(match.opponentPlays![1]).result).toBe('中场逼抢未果 · 我方持球')
})
