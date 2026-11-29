import { describe, expect, it } from 'vitest'
import { baseBuild, addTrainedCard, equipCard } from '../src/game/cards.ts'
import { createPlayerFromSeed, PLAYER_SEEDS } from '../src/game/data/players.ts'
import { POSITION_BASIC_SKILLS } from '../src/game/data/skills.ts'
import { starTraitOf } from '../src/game/data/star-traits.ts'
import { keeperLoadoutFor } from '../src/game/keeper-profiles.ts'
import { upgradeStarTraits } from '../src/game/names.ts'
import { createTrainingSession } from '../src/game/training.ts'
import { createWorldGame } from '../src/game/world.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { SettlementKernel } from '../src/game/match/resolution.ts'
import { inputFor, makeTeams } from './helpers.ts'

const keeper = (seedId: string) => createPlayerFromSeed(PLAYER_SEEDS.find(seed => seed.id === seedId)!)

describe('真实门将各有招牌', () => {
  it('球员库所有实名门将都有专属特性，多套彩虹技能方向且不占额外槽位', () => {
    const players = PLAYER_SEEDS.filter(seed => seed.pos === 'GK').map(createPlayerFromSeed)
    const traits = players.map(player => starTraitOf(player.traitId)!)
    expect(players.length).toBeGreaterThan(30)
    expect(new Set(traits.map(trait => trait.name)).size).toBe(players.length)
    expect(new Set(traits.map(({ name: _name, ...effect }) => JSON.stringify(effect))).size).toBe(players.length)
    expect(new Set(players.map(p => p.signatureSkill))).toEqual(new Set(POSITION_BASIC_SKILLS.GK))
    for (const player of players) {
      expect(player.traitId).toMatch(/^star_p\d+_keeper$/)
      expect(player.skills).toEqual([player.signatureSkill])
      expect(player.skillTiers?.[player.signatureSkill!]).toBe('rainbow')
    }
    expect(keeper('p001').signatureSkill).toBe('gk_safe_hands')
    expect(keeper('p006').signatureSkill).toBe('gk_high_ball')
    expect(keeper('p008').signatureSkill).toBe('gk_sweeper')
    expect(keeper('p016').signatureSkill).toBe('gk_long_kick')
    const unrelated = { ...keeper('p001'), enName: 'Not Buffon' }
    expect(keeperLoadoutFor(unrelated)).toBeUndefined()
  })

  it('马丁内斯扑点与埃德森长传在现有结算中按场景触发，不是改名', () => {
    const { roster, lineup } = makeTeams()
    const engine = new MatchEngine({ seed: 1, home: inputFor(roster, lineup, 'home', 'Home'), away: inputFor(roster, lineup, 'away', 'Away'), knockout: true })
    const taker = engine.state.teams[0].players.find(p => p.position !== 'GK')!
    const gk = engine.state.teams[1].players.find(p => p.position === 'GK')!
    taker.skills = []
    taker.traitId = 'star_neutral'
    gk.skills = []
    gk.traitId = 'star_neutral'
    const kernel = new SettlementKernel({ eff: () => 55, traitConditionMet: () => true }, { simV2: true, legacyRules: false, markSkill() {} })
    const baseline = kernel.shootoutKickOdds(taker, gk)
    gk.traitId = keeper('p019').traitId
    expect(baseline - kernel.shootoutKickOdds(taker, gk)).toBeCloseTo(0.07)
    expect(kernel.passTraitDelta(gk, null, 'long', 0, 30)).toBe(0)
    gk.traitId = keeper('p016').traitId
    expect(kernel.shootoutKickOdds(taker, gk)).toBe(baseline)
    expect(kernel.passTraitDelta(gk, null, 'long', 0, 30)).toBeCloseTo(0.06)
    expect(kernel.passTraitDelta(gk, null, 'short', 0, 10)).toBe(0)
  })

  it('旧档只换原始招牌，成品卡与培养候选保留学到的其他技能；快照原样保留', () => {
    const game = createWorldGame(418)
    const buffon = keeper('p001')
    buffon.traitId = 'star_p001'
    buffon.signatureSkill = 'gk_reflexes'
    buffon.skills = ['gk_reflexes']
    buffon.skillTiers = { gk_reflexes: 'rainbow' }
    game.roster.push(buffon)
    const attrs = { ...buffon.attrs }
    const trained = addTrainedCard(game, createTrainingSession({
      ...buffon, skills: ['gk_reflexes', 'gk_high_ball'], skillTiers: { gk_reflexes: 'rainbow', gk_high_ball: 'gold' },
    }, 111))
    const chosen = addTrainedCard(game, createTrainingSession({
      ...buffon, skills: ['gk_close_down'], skillTiers: { gk_close_down: 'gold' },
    }, 112))
    expect(equipCard(game, buffon.id, trained.id).ok).toBe(true)
    const session = createTrainingSession({ ...buffon, skills: ['gk_reflexes', 'gk_long_kick'], skillTiers: { gk_reflexes: 'rainbow', gk_long_kick: 'silver' } }, 123)
    game.training[buffon.id] = session
    game.traitsVersion = 2
    const snapshot = { traitId: buffon.traitId, skills: buffon.skills }
    game.activeMatch = { engineState: snapshot } as any
    const frozen = structuredClone(snapshot)
    expect(upgradeStarTraits(game)).toBe(true)
    expect(buffon.traitId).toBe('star_p001_keeper')
    expect(buffon.attrs).toEqual(attrs)
    expect(buffon.skills).toEqual(['gk_safe_hands', 'gk_high_ball'])
    expect(trained.skillTiers).toEqual({ gk_safe_hands: 'rainbow', gk_high_ball: 'gold' })
    expect(session.candidate.skills).toEqual(['gk_safe_hands', 'gk_long_kick'])
    expect(chosen.skills).toEqual(['gk_close_down'])
    expect(baseBuild(buffon).skills).toEqual(['gk_safe_hands'])
    expect(snapshot).toEqual(frozen)
    expect(starTraitOf('star_p001')?.name).toBe('闪击魔掌')
    expect(upgradeStarTraits(game)).toBe(false)
  })
})
