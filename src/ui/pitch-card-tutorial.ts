import { createPitchCardMatch, STARTER_NEWBIE_DECK, type PitchCardMatchState } from '../game/events/pitch-cards/index.ts'

export function createLesson(): PitchCardMatchState {
  const match = createPitchCardMatch({
    matchId: 'tutorial', mode: 'practice', seed: 6,
    playerName: '我方', playerDeckName: '教学', playerStyle: 'balanced', playerCards: STARTER_NEWBIE_DECK,
    opponentGhostId: 'coach', opponentName: '陪练教练', opponentDeckName: '教学', opponentStyle: 'balanced', opponentCards: STARTER_NEWBIE_DECK,
  })
  match.sides[0].hand = ['mid_runner', 'act_lowshot', 'def_fullback']
  match.sides[1].hand = ['fwd_youth']
  return match
}

export function coachHint(match: PitchCardMatchState, selected: number | null) {
  if (match.round === 1) {
    if (match.pending.length) return '虚线牌还没翻开。点「同时翻牌」，看看对手选了哪一路。'
    return selected === null ? '先点手牌「跑动工兵」。左上角 1 是费用，战力 2 是它能拿的分。' : '点左路，把 2 点战力放在那里。所有球员都能放任意一路。'
  }
  if (match.round === 2 && !match.pending.length) return '现在有 2 费。试着用「贴地斩」抢第二路，不要把所有牌堆在一起。'
  return '继续练习到第 6 回合，或随时退出。优先补强分差小的两路。'
}
