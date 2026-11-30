import { describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { restoreActiveEngine, startSingleChallenge } from '../src/game/actions.ts'
import { caOf, costAttrs } from '../src/game/ca.ts'
import { createPlayerFromSeed, PLAYER_SEEDS } from '../src/game/data/players.ts'
import { FORMATIONS } from '../src/game/data/formations.ts'
import { slotPositionValue } from '../src/game/detailed-positions.ts'
import { isMainAttr, matchAttrRating } from '../src/game/scale.ts'
import { computeBaseLineupFamiliarity } from '../src/game/squad.ts'
import { toMatchPlayer } from '../src/game/match/team.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import { playerPenaltyAbility } from '../src/ui/penalty/training.ts'

const field = () => createPlayerFromSeed(PLAYER_SEEDS.find(seed => seed.pos !== 'GK')!)
const keeper = () => createPlayerFromSeed(PLAYER_SEEDS.find(seed => seed.pos === 'GK')!)

describe('隐藏属性比赛评分下调 30%', () => {
  it('20 点降至 70 分、35 点恢复至原 20 点的 100 分，门将主属性不受影响', () => {
    for (const [stored, rating] of [[0, 0], [10, 35], [20, 70], [25, 80], [30, 90], [35, 100], [40, 110]] as const) {
      expect(matchAttrRating('teamwork', stored, false)).toBeCloseTo(rating)
      expect(matchAttrRating('teamwork', stored, true)).toBeCloseTo(rating)
    }
    expect(matchAttrRating('composure', 20, false)).toBe(70)
    expect(matchAttrRating('composure', 900, true)).toBe(60)
    expect(matchAttrRating('shooting', 1500, false)).toBe(100)
    expect(matchAttrRating('reflexes', 1500, true)).toBe(100)
  })

  it('新旧卡只改变比赛输入，卡片属性和 CA 保持原样', () => {
    for (const p of [field(), keeper()]) {
      const gk = p.positions.GK > 0
      for (const hidden of [20, 35]) {
        for (const key of costAttrs(gk)) if (!isMainAttr(key, gk)) p.attrs[key] = hidden
        const attrs = structuredClone(p.attrs)
        const ca = caOf(p.attrs, gk)
        const match = toMatchPlayer(p, 'home', gk ? 'gk_sweeper' : 'st_finisher', 'slot', gk ? 'GK' : 'ST')
        expect(match.attrs.teamwork).toBeCloseTo(hidden === 20 ? 70 : 100)
        expect(p.attrs).toEqual(attrs)
        expect(caOf(p.attrs, gk)).toBe(ca)
      }
    }
  })

  it('所有隐藏属性从旧 20 调到新 35 后，比赛属性入参和旧规则逐项相同', () => {
    for (const p of [field(), keeper()]) {
      const gk = p.positions.GK > 0
      for (const key of costAttrs(gk)) if (!isMainAttr(key, gk)) p.attrs[key] = 35
      const match = toMatchPlayer(p, 'home', gk ? 'gk_sweeper' : 'st_finisher', 'slot', gk ? 'GK' : 'ST')
      for (const key of costAttrs(gk)) if (!isMainAttr(key, gk)) expect(match.attrs[key], key).toBe(100)
    }
  })

  it('比赛战术熟练度计算使用相同的七折评分', () => {
    const game = createInitialGame(19)
    game.lineup.matchPlan = 'allOutWin'
    for (const player of game.roster) {
      player.attrs.decisions = 20
      player.attrs.teamwork = 20
    }
    const slots = FORMATIONS[game.lineup.formationId].slots
    const profSum = slots.reduce((sum, slot) => {
      const starter = game.lineup.starters.find(item => item.slotId === slot.id)
      const player = game.roster.find(item => item.id === starter?.playerId)
      return sum + (player ? Math.min(1, Math.max(0, slotPositionValue(player, slot) / 100)) : 0)
    }, 0)
    const filled = slots.filter(slot => game.roster.some(player => player.id === game.lineup.starters.find(item => item.slotId === slot.id)?.playerId)).length
    const expected = 0.44 + 0.34 * profSum / slots.length + 0.12 * 0.7 * filled / slots.length
    expect(computeBaseLineupFamiliarity(game.roster, game.lineup, 1)).toBe(Math.round(Math.min(1, Math.max(0.5, expected)) * 1000) / 1000)
  })

  it('点球小游戏使用相同评分，守门员的主属性镇定不打折', () => {
    const p = field()
    p.attrs.composure = 20
    expect(playerPenaltyAbility(p).composure).toBe(0.7)
    const gk = keeper()
    gk.attrs.composure = 900
    expect(playerPenaltyAbility(gk).composure).toBe(0.6)
  })

  it('新比赛使用新评分，已保存的进行中比赛按已有快照继续，不二次折减', () => {
    const game = createInitialGame(31)
    for (const player of game.roster) player.attrs.teamwork = 20
    expect(startSingleChallenge(game, game.aiTeams[0].id).ok).toBe(true)
    const engine = restoreActiveEngine(game)!
    expect(engine).toBeInstanceOf(PesEngine)
    expect(engine.state.teams[0].players[0].attrs.teamwork).toBe(70)
    const saved = engine.serialize()
    // 模拟更新前已开赛的快照，其旧评分应原样恢复，不能乘两次或中途变更。
    saved.teams[0].players[0].attrs.teamwork = 100
    expect(PesEngine.restore(saved).state.teams[0].players[0].attrs.teamwork).toBe(100)
    const legacy = structuredClone(saved)
    delete legacy.pes
    legacy.rulesVersion = 3
    expect(MatchEngine.fromState(legacy).state.teams[0].players[0].attrs.teamwork).toBe(100)
  })
})
