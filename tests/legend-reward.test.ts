import { describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { addLegendBook, awardLegendReward, ensureLegendBooks, hasLegendBook } from '../src/game/legend-books.ts'
import { startTraining, setTrainingBookLoadout } from '../src/game/actions.ts'
import { SKILLS } from '../src/game/data/skills.ts'
import { LEGEND_SKILL_DROPS } from '../src/game/data/legend-skills.ts'
import { applyPveResult } from '../src/game/pve.ts'
import type { MatchContext, MatchRecord } from '../src/game/types.ts'

const TEAM = 'milan-1988-89'

describe('传奇挑战技能书奖励', () => {
  it('平局给金书，胜利将同名金书升级为彩书，重复胜利转球迷', () => {
    const game = createInitialGame(21)
    const skill = LEGEND_SKILL_DROPS[TEAM]
    expect(awardLegendReward(game, TEAM, 'draw', false).book).toEqual({ id: skill, tier: 'gold' })
    expect(hasLegendBook(game, skill, 'gold')).toBe(true)
    const win = awardLegendReward(game, TEAM, 'win', true)
    expect(win.book).toEqual({ id: skill, tier: 'rainbow' })
    expect(game.legendBooks).toEqual([{ id: skill, tier: 'rainbow' }])
    const fans = game.economy!.fans
    const duplicate = awardLegendReward(game, TEAM, 'win', false)
    expect(duplicate.book).toBeUndefined()
    expect(duplicate.duplicateFans).toBe(800)
    expect(game.economy!.fans).toBe(fans + 800)
    const duplicateAgain = awardLegendReward(game, TEAM, 'win', false)
    expect(duplicateAgain.duplicateFans).toBeUndefined()
    expect(game.economy!.fans).toBe(fans + 800)
    expect(awardLegendReward(game, TEAM, 'draw', false).book).toBeUndefined()
  })

  it('首胜按档位发球迷和资金，且同一场只发一次', () => {
    const game = createInitialGame(22)
    const beforeFans = game.economy!.fans
    const beforeMoney = game.economy!.balance
    const first = awardLegendReward(game, TEAM, 'win', true)
    expect(first.firstWin).toEqual({ fans: 1100, money: 1_200_000 })
    expect(game.economy!.fans).toBe(beforeFans + 1100)
    expect(game.economy!.balance).toBe(beforeMoney + 1_200_000)
    const again = awardLegendReward(game, TEAM, 'win', false)
    expect(again.firstWin).toBeUndefined()
  })

  it('传奇赛果接入进度：胜利发彩书，平局发金书', () => {
    const game = createInitialGame(24)
    const context = { isLeague: false, mode: 'legend', opponentId: `legend-${TEAM}`, homeAway: 'home', seed: 1 } as MatchContext
    const record = (result: 'win' | 'draw', home: number, away: number): MatchRecord => ({ id: `m-${result}`, result, score: { home, away } } as MatchRecord)
    applyPveResult(game, record('win', 2, 1), context)
    expect(game.pve!.legends[TEAM].won).toBe(1)
    expect(hasLegendBook(game, LEGEND_SKILL_DROPS[TEAM], 'rainbow')).toBe(true)
    const drawGame = createInitialGame(25)
    applyPveResult(drawGame, record('draw', 1, 1), context)
    expect(drawGame.pve!.legends[TEAM].drawn).toBe(1)
    expect(hasLegendBook(drawGame, LEGEND_SKILL_DROPS[TEAM], 'gold')).toBe(true)
  })

  it('旧档只保留最高稀有度，并合并同一技能的书槽键', () => {
    const game = createInitialGame(23)
    const playerId = game.roster[0].id
    game.legendBooks = [
      { id: 'lg_marathon', tier: 'gold' },
      { id: 'lg_marathon', tier: 'rainbow' },
      { id: 'lg_marathon', tier: 'silver' },
      { id: 'lg_marathon', tier: 'gold' },
      { id: 'not-a-skill' as never, tier: 'rainbow' },
      { id: 'long_shot', tier: 'silver' },
    ]
    game.trainingBooksByPlayer = { [playerId]: ['lg_marathon:gold', 'long_shot:silver', 'lg_marathon:rainbow'] }
    expect(ensureLegendBooks(game)).toBe(true)
    expect(game.legendBooks).toEqual([{ id: 'lg_marathon', tier: 'rainbow' }, { id: 'long_shot', tier: 'silver' }])
    expect(game.trainingBooksByPlayer[playerId]).toEqual(['lg_marathon:rainbow', 'long_shot:silver'])
    expect(ensureLegendBooks(game)).toBe(false)
  })

  it('银书可升金、升彩且不降档；旧书槽键可继续使用，不影响正在进行的培养', () => {
    const game = createInitialGame(23)
    const player = game.roster.find((item) => item.positions.GK === 0 && !item.skills.includes('lg_marathon'))!
    const staleKeys = ['lg_marathon:silver']
    expect(addLegendBook(game, 'lg_marathon', 'silver')).toBe(true)
    expect(setTrainingBookLoadout(game, player.id, staleKeys).ok).toBe(true)
    expect(addLegendBook(game, 'lg_marathon', 'gold')).toBe(true)
    expect(game.trainingBooksByPlayer![player.id]).toEqual(['lg_marathon:gold'])

    expect(startTraining(game, player.id, 23, staleKeys, 0, false).ok).toBe(true)
    expect(game.training[player.id].books).toEqual([{ id: 'lg_marathon', tier: 'gold' }])
    expect(addLegendBook(game, 'lg_marathon', 'rainbow')).toBe(true)
    expect(addLegendBook(game, 'lg_marathon', 'gold')).toBe(false)
    expect(addLegendBook(game, 'lg_marathon', 'rainbow')).toBe(false)
    expect(game.legendBooks).toEqual([{ id: 'lg_marathon', tier: 'rainbow' }])
    expect(game.trainingBooksByPlayer![player.id]).toEqual(['lg_marathon:rainbow'])
    expect(game.training[player.id].books).toEqual([{ id: 'lg_marathon', tier: 'gold' }])
  })

  it('不同技能 ID 不使用同一个名称', () => {
    const names = Object.values(SKILLS).map((skill) => skill.name)
    expect(new Set(names).size).toBe(names.length)
  })
})
