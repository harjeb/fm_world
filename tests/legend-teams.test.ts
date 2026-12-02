import { beforeAll, describe, expect, it } from 'vitest'
import { loadPveContent } from '../src/game/pve-content.ts'
beforeAll(loadPveContent)
import { LEGEND_TIER_CA, legendTeamById } from '../src/game/legend.ts'
import { CLASSIC_LEGEND_TEAMS, LEGEND_TEAMS, SS_LEGEND_TEAMS, SSS_LEGEND_TEAMS, legendTierOf } from '../src/game/data/legend-teams.ts'
import { LEGEND_SKILLS, LEGEND_SKILL_IDS } from '../src/game/data/legend-skills.ts'
import { SKILLS, basicSkillScopeMatches, skillCapacity, skillCategory } from '../src/game/data/skills.ts'
import { isShopDebuffSkill } from '../src/game/data/shop-debuff-skills.ts'
import { isExclusiveSkill } from '../src/game/data/tsubasa-specials.ts'
import { FORMATIONS } from '../src/game/data/formations.ts'
import { startingCa } from '../src/game/pve-strength.ts'
import { legendCoachForClub } from '../src/game/legend-coaches.ts'
import { teamInputFromAI } from '../src/game/match/setup.ts'
import { restoreActiveEngine, startLegendChallenge } from '../src/game/actions.ts'
import { createInitialGame } from '../src/game/state.ts'
import { validateLineup } from '../src/game/squad.ts'

describe('传奇队数据', () => {
  it('70 支（50 支经典，SS / SSS 各 10 支），每队 16 人，主属性平均目标在 80–100', () => {
    expect(CLASSIC_LEGEND_TEAMS).toHaveLength(50)
    expect(SS_LEGEND_TEAMS).toHaveLength(10)
    expect(SSS_LEGEND_TEAMS).toHaveLength(10)
    expect(new Set(LEGEND_TEAMS.map(({ id }) => id)).size).toBe(70)
    for (const def of LEGEND_TEAMS) {
      expect(def.players, def.id).toHaveLength(16)
      for (const player of def.players) {
        expect(player[5], `${def.id} ${player[1]}`).toBeGreaterThanOrEqual(80)
        expect(player[5], `${def.id} ${player[1]}`).toBeLessThanOrEqual(100)
      }
    }
  })

  it('每队都能构建出合法阵容，首发位置与阵型槽位匹配', () => {
    for (const def of LEGEND_TEAMS) {
      const team = legendTeamById(def.id)
      expect(team, def.id).toBeTruthy()
      expect(validateLineup(team!.players, team!.lineup).valid).toBe(true)
      const byId = new Map(team!.players.map((player) => [player.id, player]))
      for (const starter of team!.lineup.starters) {
        const slot = FORMATIONS[def.formationId].slots.find((item) => item.id === starter.slotId)!
        const player = byId.get(starter.playerId)!
        expect(player.positions[slot.position], `${def.id} ${player.name} ${slot.position}`).toBeGreaterThanOrEqual(80)
      }
      expect(team!.lineup.starters).toHaveLength(11)
      expect(team!.lineup.bench).toHaveLength(5)
    }
  })

  it('冻结后的首发 CA 落在六个档位区间，且档位严格分离', () => {
    const byTier = new Map<string, number[]>()
    for (const def of LEGEND_TEAMS) {
      const team = legendTeamById(def.id)!
      const ca = startingCa(team)
      const [min, max] = LEGEND_TIER_CA[def.tier]
      expect(ca, def.id).toBeGreaterThanOrEqual(min - 0.01)
      expect(ca, def.id).toBeLessThanOrEqual(max + 0.01)
      byTier.set(def.tier, [...(byTier.get(def.tier) ?? []), ca])
    }
    const tiers = ['SSS', 'SS', 'S+', 'S', 'A', 'B'] as const
    for (let index = 0; index < tiers.length - 1; index++) {
      const lower = byTier.get(tiers[index])!, higher = byTier.get(tiers[index + 1])!
      expect(Math.min(...lower)).toBeGreaterThan(Math.max(...higher))
    }
    for (const [tier, target] of [['SS', 1500], ['SSS', 1800]] as const) {
      expect(byTier.get(tier)!.reduce((sum, ca) => sum + ca, 0) / 10).toBeCloseTo(target, 4)
    }
  })

  it('SS / SSS 全员拥有满彩技，技能与位置相符，教练和自动喊话进入比赛输入', () => {
    for (const def of [...SS_LEGEND_TEAMS, ...SSS_LEGEND_TEAMS]) {
      const team = legendTeamById(def.id)!
      expect(legendTierOf(team.id)).toBe(def.tier)
      expect(CLASSIC_LEGEND_TEAMS.find(({ id }) => id === def.id.replace(/-sss?$/, ''))?.players).toEqual(def.players)
      expect(Number(def.season.slice(0, 4))).toBeGreaterThanOrEqual(2000)
      expect(team.legendCoachClubId).toBe(def.legendCoachClubId)
      expect(legendCoachForClub(team.legendCoachClubId), def.id).toBeDefined()
      expect(team.lineup.autoShout).toBe(true)
      expect(teamInputFromAI(team)).toMatchObject({ aiCoach: true, autoShout: true, legendCoachClubId: def.legendCoachClubId })
      for (const player of team.players) {
        const gk = player.positions.GK > 0
        expect(player.skills).toContain(player.signatureSkill)
        expect(skillCategory(player.signatureSkill!)).toBe('main')
        expect(new Set(player.skills).size).toBe(6)
        for (const category of ['main', 'auxiliary'] as const) {
          expect(player.skills.filter(id => skillCategory(id) === category)).toHaveLength(skillCapacity(category))
        }
        for (const id of player.skills) {
          expect(SKILLS[id], id).toBeDefined()
          expect(isShopDebuffSkill(id) || isExclusiveSkill(id)).toBe(false)
          expect(player.skillTiers?.[id]).toBe('rainbow')
          expect(basicSkillScopeMatches(id, gk)).toBe(true)
          const skill = LEGEND_SKILL_IDS.find(skillId => skillId === id)
          if (skill) expect(['any', gk ? 'gk' : 'field']).toContain(LEGEND_SKILLS[skill].scope)
        }
      }
    }
  })

  it.each([
    ['boca-2000-01-ss', '卡洛斯·比安奇'],
    ['barcelona-2010-11-sss', '瓜迪奥拉'],
  ])('%s 在完整模拟中自动喊话并触发传奇教练加成', (id, coach) => {
    const game = createInitialGame(32)
    expect(startLegendChallenge(game, id).ok).toBe(true)
    const engine = restoreActiveEngine(game)!
    expect(engine.state.teams[1]).toMatchObject({ aiCoach: true, autoShout: true, legendCoachClubId: legendTeamById(id)!.legendCoachClubId })
    const result = engine.simulate()
    expect(result.teams[1].shoutHistory).toContainEqual(expect.objectContaining({
      auto: true, legendCoach: expect.objectContaining({ name: coach }),
    }))
    if (id === 'barcelona-2010-11-sss') {
      expect(result.teams[1].shoutHistory?.some(shout => shout.legendCoach?.skill === '传控指挥')).toBe(true)
    }
  })

  it('同一队内没有重复的英文名', () => {
    for (const def of LEGEND_TEAMS) {
      const names = def.players.map((player) => player[1])
      expect(new Set(names).size, def.id).toBe(names.length)
    }
  })
})
