import { STARTER_NEWBIE_DECK } from '../game/events/pitch-cards/cards.ts'
import { applyPitchCardMove, createPitchCardMatch } from '../game/events/pitch-cards/engine.ts'
import type { PitchCardMatchState, PitchCardMove } from '../game/events/pitch-cards/types.ts'
import { planDeployment } from './pitch-card-deployment.ts'

export interface PitchCardLesson {
  match: PitchCardMatchState
  step: number
}

// The two opening cards use the same one-click placement as a normal match.
export const lessonSteps = [
  { target: 'hand', title: '点「中场永动机」', hint: '球在中场，先派人控球。你有 2 点行动点（AP），点这张牌会花 1 点，球员自动上到中场。' },
  { target: 'hand', title: '再点「边路快马」', hint: '还剩 1 AP。先手首回合不能射门，先让前锋自动去敌方后场等球。推进时只有球会往前走。' },
  { target: 'end_turn', title: '点「结束回合」', hint: 'AP 用完了，轮到对手。下回合会补充 AP 并抽一张牌。留意中场的球权变化。' },
  { target: 'base_steal', title: '点「基础逼抢」抢回球', hint: '对手用「凶狠抢断」拿走了球。现在中场逼抢战力我方 4、对方 2，花 1 AP 就能抢回来。' },
  { target: 'base_advance', title: '点「基础推进」向前传球', hint: '现在你控球。中场战力 3 比 2，能把球送到前锋脚下。推进和逼抢都要高过对手，平手不算成功。' },
  { target: 'base_shot', title: '点「基础射门」', hint: '还剩 1 AP。前锋的射门威力是 3，对方门线防线是 2。威力更高，这球能进！' },
] as const

export function createLesson(): PitchCardLesson {
  const match = createPitchCardMatch({
    matchId: 'tutorial', mode: 'practice', seed: 1, firstSide: 0,
    playerName: '你', playerDeckName: '教学卡组', playerStyle: 'balanced', playerCards: STARTER_NEWBIE_DECK,
    opponentGhostId: 'coach', opponentName: '陪练教练', opponentDeckName: '教学卡组',
    opponentStyle: 'balanced', opponentCards: STARTER_NEWBIE_DECK,
  })
  match.sides[0].hand = ['mid_dynamo', 'fwd_winger', 'def_rookie', 'act_onetwo', 'sh_encourage']
  match.sides[1].hand = ['mid_runner', 'act_tackle', 'gk_steady', 'def_fullback', 'sh_rest']
  return { match, step: 0 }
}

export function advanceLesson(lesson: PitchCardLesson, step: number): string | undefined {
  const current = lessonSteps[step]
  if (!current || step !== lesson.step) return
  const moves: PitchCardMove[] = []
  if (current.target === 'hand') {
    const move = planDeployment(lesson.match.sides[0], 0)
    if (move.type === 'substitute') return '教学区域已满，请重新开始教学。'
    moves.push(move)
  } else if (current.target === 'end_turn') {
    moves.push(
      { type: 'end_turn' },
      { type: 'play_card', handIndex: 0, zone: 1 },
      { type: 'play_card', handIndex: 0 },
      { type: 'end_turn' },
    )
  } else {
    moves.push({ type: current.target })
  }
  for (const move of moves) {
    const result = applyPitchCardMove(lesson.match, lesson.match.activeSide, move)
    if (!result.ok) return result.error
  }
  lesson.step++
}
