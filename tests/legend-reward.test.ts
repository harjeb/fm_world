import { describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { addLegendBook, awardLegendReward, ensureLegendBooks, hasLegendBook } from '../src/game/legend-books.ts'
import { startTraining, setTrainingBookLoadout } from '../src/game/actions.ts'
import { SKILLS } from '../src/game/data/skills.ts'
import { LEGEND_SKILL_DROPS } from '../src/game/data/legend-skills.ts'
import { applyPveResult, ensurePve, syncLegendMasteryRewards } from '../src/game/pve.ts'
import { CLASSIC_LEGEND_TEAMS, SS_LEGEND_TEAMS, SSS_LEGEND_TEAMS } from '../src/game/data/legend-teams.ts'
import { ACHIEVEMENTS, buildAchievementContext } from '../src/game/achievements.ts'
import { equipClubCosmetics } from '../src/game/club-cosmetics.ts'
import type { GameState, MatchContext, MatchRecord } from '../src/game/types.ts'

const TEAM = 'milan-1988-89'
const win = { result: 'win', score: { home: 2, away: 1 } } as MatchRecord
const legendContext = (id: string) => ({ isLeague: false, mode: 'legend', opponentId: `legend-${id}`, homeAway: 'home' }) as MatchContext
const beaten = { played: 1, won: 1, drawn: 0, lost: 0, goals: 2, conceded: 1 }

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

  it.each([
    { teams: SS_LEGEND_TEAMS, title: 'legend_ss_clear', style: 'gold' },
    { teams: SSS_LEGEND_TEAMS, title: 'legend_sss_clear', style: 'rainbow' },
  ] as const)('$title 仅在该档十队全通时解锁；各赛果均无技能书、资金及球迷奖励', ({ teams, title, style }) => {
    const game = createInitialGame(30)
    const originalEconomy = structuredClone(game.economy)
    const originalBooks = structuredClone(game.legendBooks)
    const last = teams.at(-1)!
    for (const { id } of teams) {
      for (const result of ['win', 'draw', 'loss'] as const) {
        for (const first of [true, false]) expect(awardLegendReward(game, id, result, first)).toEqual({})
      }
      if (id !== last.id) applyPveResult(game, win, legendContext(id))
    }
    expect(syncLegendMasteryRewards(game)).toBe(false)
    expect(equipClubCosmetics(game, { equippedTitle: title, equippedNameStyle: style }).ok).toBe(false)
    applyPveResult(game, { result: 'draw', score: { home: 1, away: 1 } } as MatchRecord, legendContext(last.id))
    expect(game.cosmetics?.unlockedTitles ?? []).not.toContain(title)
    applyPveResult(game, win, legendContext(last.id))
    applyPveResult(game, win, legendContext(last.id))
    expect(game.cosmetics?.unlockedTitles).toEqual([title])
    expect(game.cosmetics?.unlockedNameStyles).toEqual([style])
    expect(game.cosmetics?.unlockedKitPatterns).toHaveLength(8)
    expect(game.cosmetics?.unlockedKitDecals).toHaveLength(8)
    expect(game.economy).toEqual(originalEconomy)
    expect(game.legendBooks).toEqual(originalBooks)
    expect(game.legendRepeatFans).toEqual({})
    expect(equipClubCosmetics(game, { equippedTitle: title, equippedNameStyle: style }).ok).toBe(true)
    expect(syncLegendMasteryRewards(game)).toBe(false)

    const migrated: GameState = { ...game, cosmetics: undefined }
    ensurePve(migrated)
    expect(migrated.cosmetics?.unlockedNameStyles).toEqual([style])
    expect(migrated.cosmetics?.unlockedTitles).toEqual([title])
    expect(migrated.cosmetics?.unlockedKitPatterns).toHaveLength(8)
    expect(migrated.cosmetics?.unlockedKitDecals).toHaveLength(8)
  })

  it('经典全通仍计算 50 支经典队，通用挑战里程碑可计入荣誉档', () => {
    const game = createInitialGame(31)
    const defs = [...CLASSIC_LEGEND_TEAMS, ...SS_LEGEND_TEAMS, ...SSS_LEGEND_TEAMS]
    const missing = CLASSIC_LEGEND_TEAMS.find(({ tier }) => tier === 'B')!
    game.pve!.legends = Object.fromEntries(defs.filter(({ id }) => id !== missing.id).map(({ id }) => [id, beaten]))
    const achievement = (id: string) => ACHIEVEMENTS.find(item => item.id === id)!
    const classic = achievement('feat_legend_all_50')
    expect(classic.target).toBe(50)
    expect(classic.progressOf(buildAchievementContext(game))).toBe(49)
    game.pve!.legends[missing.id] = beaten
    expect(classic.progressOf(buildAchievementContext(game))).toBe(50)

    game.pve!.legends = Object.fromEntries(SS_LEGEND_TEAMS.map(({ id }) => [id, beaten]))
    const ctx = buildAchievementContext(game)
    expect(achievement('legend_win_1').progressOf(ctx)).toBe(10)
    expect(achievement('legend_win_5').progressOf(ctx)).toBe(10)
    expect(achievement('feat_legend_splus_win').progressOf(ctx)).toBe(0)
  })

  it('每个 SS 和 SSS 对手只在首胜时解锁自己的一件球衣外观', () => {
    const game = createInitialGame(34)
    const context = legendContext('chelsea-2004-05-ss')
    applyPveResult(game, { ...win, result: 'draw', score: { home: 1, away: 1 } }, context)
    expect(game.cosmetics?.unlockedKitPatterns ?? []).not.toContain('kp_center_band')
    applyPveResult(game, win, context)
    applyPveResult(game, win, context)
    expect(game.cosmetics?.unlockedKitPatterns.filter(id => id === 'kp_center_band')).toEqual(['kp_center_band'])
    expect(game.cosmetics?.unlockedTitles).toEqual([])
    const oldSave: GameState = { ...game, cosmetics: undefined }
    ensurePve(oldSave)
    expect(oldSave.cosmetics?.unlockedKitPatterns).toContain('kp_center_band')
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
