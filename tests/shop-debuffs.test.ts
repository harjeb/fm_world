import { describe, expect, it } from 'vitest'
import { SHOP_DEBUFF_FIRST_SEASON, SHOP_DEBUFF_SKILLS, SHOP_DEBUFF_SKILL_IDS, isShopDebuffSkill } from '../src/game/data/shop-debuff-skills.ts'
import { skillEffectText } from '../src/game/data/skill-effects.ts'
import { addLegendBook } from '../src/game/legend-books.ts'
import { canChooseTrainingBook } from '../src/game/legend-learning.ts'
import { awardLeagueBookDrops } from '../src/game/league-book-drops.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { MatchRatings } from '../src/game/match/ratings.ts'
import { SettlementKernel, type PassType } from '../src/game/match/resolution.ts'
import type { MatchPlayerState } from '../src/game/match/types.ts'
import { SHOP_BOOK_PRICE, buyShopBook, shopCatalog } from '../src/game/shop.ts'
import { createInitialGame } from '../src/game/state.ts'
import type { SkillId, SkillTier } from '../src/game/types.ts'
import { inputFor, makeTeams } from './helpers.ts'

function equip(player: MatchPlayerState, skills: SkillId[], tier: SkillTier = 'gold') {
  player.skills = skills
  player.skillTiers = Object.fromEntries(skills.map(id => [id, tier]))
}

function setup() {
  const { roster, lineup } = makeTeams()
  const engine = new MatchEngine({ seed: 43, home: inputFor(roster, lineup, 'home', 'Home'), away: inputFor(roster, lineup, 'away', 'Away'), knockout: false, rulesVersion: 2 })
  const state = engine.state
  const [home, away] = state.teams
  const passer = home.players.find(p => p.position !== 'GK')!
  const receiver = home.players.filter(p => p.position !== 'GK')[1]
  const keeper = away.players.find(p => p.position === 'GK')!
  const homeKeeper = home.players.find(p => p.position === 'GK')!
  const defender = away.players.find(p => p.position !== 'GK')!
  for (const p of [...home.players, ...away.players]) {
    equip(p, [])
    for (const key of Object.keys(p.attrs) as (keyof typeof p.attrs)[]) p.attrs[key] = 50
    p.traitId = 'star_test_neutral'
    p.foot = 'B'; p.stamina = p.maxStamina
    p.onPitch = [passer, receiver, keeper, defender, homeKeeper].includes(p)
  }
  Object.assign(passer, { x: 40, y: 32 }); Object.assign(receiver, { x: 62, y: 32 })
  Object.assign(defender, { x: 43, y: 32 }); Object.assign(keeper, { x: 97, y: 32 })
  const ratings = new MatchRatings(() => state, () => state.durationSeconds)
  const marks: [string, SkillId, boolean, boolean][] = []
  const kernel = (options: { legacy?: boolean } = {}) => new SettlementKernel(ratings, {
    legacyRules: !!options.legacy, simV2: true, markSkill: (p, id, condition, applied) => marks.push([p.id, id, condition, applied]),
  })
  const pass = (model: SettlementKernel, kind: PassType, sender = passer) => model.passModel(sender, receiver, kind, away, sender, receiver, true)
  const shot = (model: SettlementKernel, header = false, penalty = false, freeKick = false) => model.shotModel(passer, home, away, { point: passer, header, penalty, freeKick }, true)
  return { state, home, away, passer, receiver, defender, keeper, homeKeeper, marks, kernel, pass, shot }
}

describe('商店减益书', () => {
  it('从新赛季参与首发抽选；此前货架不会上架、兑换或掉落减益书', () => {
    expect(SHOP_DEBUFF_SKILL_IDS).toHaveLength(20)
    for (const seed of [1, 42, 424242]) for (let season = 1; season < SHOP_DEBUFF_FIRST_SEASON; season++) {
      const shelf = shopCatalog(seed, season)
      expect(shelf).toHaveLength(12)
      expect(shelf.some(item => isShopDebuffSkill(item.id))).toBe(false)
    }
    expect(skillEffectText('sh_d_break_through', 'gold')).toContain('传球评分 −6.6')
    expect(skillEffectText('sh_d_gk_read_finisher', 'gold')).toContain('终结评分 −6')
    expect(skillEffectText('sh_d_cross_jam', 'gold')).toContain('传球评分 −7.2')
    const game = createInitialGame(11)
    const player = game.roster.find(p => !p.positions.GK)!
    const id = 'sh_d_short_jam'
    expect(buyShopBook(game, id).ok).toBe(false)
    expect(addLegendBook(game, id, 'gold')).toBe(false)
    for (let seed = 0; seed < 80; seed++) expect(awardLeagueBookDrops(game, {
      players: [{ ...player, skills: [id], skillTiers: { [id]: 'gold' } }],
      stats: [{ playerId: `home:${player.id}`, sourceId: player.id, side: 'home', minutes: 90 } as never], seed, label: 'not-released',
    })).toEqual([])
  })

  it('新季既可能抽到也可能未抽到；只可购买当季上架的书，入库后可用于培养', () => {
    const next = SHOP_DEBUFF_FIRST_SEASON
    const seeds = Array.from({ length: 50 }, (_, i) => i + 1)
    const seed = seeds.find(seed => shopCatalog(seed, next).some(offer => isShopDebuffSkill(offer.id)))!
    expect(seed).toBeDefined()
    expect(seeds.some(seed => shopCatalog(seed, next).every(offer => !isShopDebuffSkill(offer.id)))).toBe(true)
    const game = createInitialGame(seed)
    game.season.index = next
    if (game.world) game.world.seasonIndex = next
    game.shop = { points: SHOP_BOOK_PRICE, seasonClaims: {}, peakClaimedStages: [] }
    const shelf = shopCatalog(game.seed, next)
    const offer = shelf.find(item => isShopDebuffSkill(item.id))!
    expect(offer.isDebut).toBe(true)
    const offShelf = SHOP_DEBUFF_SKILL_IDS.find(id => !shelf.some(item => item.id === id))!
    expect(buyShopBook(game, offShelf).ok).toBe(false)
    expect(game.shop.points).toBe(SHOP_BOOK_PRICE)
    expect(buyShopBook(game, offer.id)).toMatchObject({ ok: true, book: { id: offer.id, tier: 'gold' }, points: 0 })
    const book = game.legendBooks?.find(item => item.id === offer.id)!
    const player = game.roster.find(p => (p.positions.GK > 0) === (offer.scope === 'gk'))!
    expect(canChooseTrainingBook(player, book).ok).toBe(true)
  })

  it('直塞断拍对无技能的普通直塞也生效，不封掉对方原有技能', () => {
    const f = setup(), k = f.kernel()
    const baseline = f.pass(k, 'through')
    const short = f.pass(k, 'short')
    equip(f.defender, ['sh_d_break_through'])
    expect(baseline.a - f.pass(k, 'through').a).toBeCloseTo(6.6)
    expect(f.pass(k, 'through').p).toBeLessThan(baseline.p)
    expect(f.pass(k, 'short')).toEqual(short)
    equip(f.passer, ['through_ball', 'lg_pass_vision'])
    const withDebuff = f.pass(k, 'through')
    expect(f.marks).toContainEqual([f.passer.id, 'through_ball', true, true])
    expect(f.marks).toContainEqual([f.defender.id, 'sh_d_break_through', true, true])
    f.defender.sentOff = true
    expect(f.pass(k, 'through').a - withDebuff.a).toBeCloseTo(6.6)
  })

  it('贴身拆招、门线识招和假眼真射无需对手携带技能；点球和直接任意球不受影响', () => {
    const f = setup(), k = f.kernel()
    const duel = k.dribbleModel(f.passer, f.defender, true)
    equip(f.defender, ['sh_d_read_feint'])
    expect(duel.a - k.dribbleModel(f.passer, f.defender, true).a).toBeCloseTo(4.2)
    expect(k.dribbleModel(f.passer, f.defender, true).p).toBeLessThan(duel.p)
    Object.assign(f.passer, { x: 90, y: 32 })
    const shot = f.shot(k)
    const penalty = f.shot(k, false, true), freeKick = f.shot(k, false, false, true)
    equip(f.keeper, ['sh_d_gk_read_finisher'])
    expect(shot.finishScore - f.shot(k).finishScore).toBeCloseTo(6)
    expect(f.shot(k).goalGivenOnTarget).toBeLessThan(shot.goalGivenOnTarget)
    expect(f.shot(k, false, true)).toEqual(penalty)
    expect(f.shot(k, false, false, true)).toEqual(freeKick)
    expect(f.marks).toContainEqual([f.keeper.id, 'sh_d_gk_read_finisher', true, true])
    equip(f.keeper, [])
    equip(f.passer, ['sh_d_disguise_finish'])
    expect(shot.gkScore - f.shot(k).gkScore).toBeCloseTo(5.4)
    expect(f.shot(k).goalGivenOnTarget).toBeGreaterThan(shot.goalGivenOnTarget)
    expect(f.shot(k, false, true)).toEqual(penalty)
    expect(f.shot(k, false, false, true)).toEqual(freeKick)
    expect(f.marks).toContainEqual([f.passer.id, 'sh_d_disguise_finish', true, true])
  })

  it.each([
    ['sh_d_short_jam', 'short'], ['sh_d_cross_jam', 'cross'], ['sh_d_long_jam', 'long'], ['sh_d_keeper_press', 'short'],
  ] as const)('%s 在对应出球场景压低传球评分，不影响远距离对手', (id, kind) => {
    const f = setup()
    const sender = id === 'sh_d_keeper_press' ? f.homeKeeper : f.passer
    Object.assign(sender, { x: 40, y: 32 })
    const k = f.kernel()
    const base = f.pass(k, kind, sender).a
    equip(f.defender, [id])
    expect(base - f.pass(k, kind, sender).a).toBeCloseTo(SHOP_DEBUFF_SKILLS[id].amount * 1.2)
    f.defender.y = 40
    expect(f.pass(k, kind, sender).a).toBeCloseTo(base)
  })

  it('弱侧诱截只压低实际传中线路的主要拦截者', () => {
    const f = setup(), k = f.kernel()
    f.passer.y = f.defender.y = f.receiver.y = 9
    const base = f.pass(k, 'cross')
    expect(base.interceptor).toBe(f.defender)
    equip(f.passer, ['sh_d_weak_side_probe'])
    expect(base.d - f.pass(k, 'cross').d).toBeCloseTo(4.8)
    expect(f.marks).toContainEqual([f.passer.id, 'sh_d_weak_side_probe', true, true])
  })

  it.each([
    'sh_d_central_channel', 'sh_d_touchline_lock', 'sh_d_box_footwork', 'sh_aux_d_tired_tackler', 'sh_aux_d_early_duel', 'sh_aux_d_late_duel',
  ] as const)('%s 的对抗减益只命中其有效场景', id => {
    const f = setup(), k = f.kernel()
    if (id === 'sh_d_touchline_lock') f.passer.y = f.defender.y = 9
    if (id === 'sh_d_box_footwork') { f.passer.x = 90; f.defender.x = 93 }
    if (id === 'sh_aux_d_late_duel') { f.state.clock = f.state.durationSeconds * 0.9; f.passer.stamina *= 0.64 }
    if (id === 'sh_aux_d_tired_tackler') f.defender.stamina *= 0.54
    const isAttacker = id === 'sh_aux_d_tired_tackler'
    const stat = isAttacker ? 'd' : 'a'
    const source = isAttacker ? f.passer : f.defender
    const base = k.dribbleModel(f.passer, f.defender, true)
    equip(source, [id])
    expect(base[stat] - k.dribbleModel(f.passer, f.defender, true)[stat]).toBeCloseTo(SHOP_DEBUFF_SKILLS[id].amount * 1.2)
    expect(f.marks).toContainEqual([source.id, id, true, true])
    const legacy = f.kernel({ legacy: true })
    const withBook = legacy.dribbleModel(f.passer, f.defender, true)
    equip(source, [])
    expect(withBook).toEqual(legacy.dribbleModel(f.passer, f.defender, true))
  })

  it.each([
    ['sh_d_close_long_shot', 75, 32, false], ['sh_d_header_contact', 88, 32, true],
    ['sh_d_gk_near_post_bait', 96, 42, false], ['sh_d_gk_long_shot_show', 75, 32, false], ['sh_d_gk_header_call', 88, 32, true],
  ] as const)('%s 压低射正率，仍受机会类型保底约束', (id, x, y, header) => {
    const f = setup(), k = f.kernel()
    Object.assign(f.passer, { x, y }); Object.assign(f.defender, { x: x + 2, y })
    const base = f.shot(k, header)
    const source = SHOP_DEBUFF_SKILLS[id].scope === 'gk' ? f.keeper : f.defender
    equip(source, [id])
    expect(f.shot(k, header).onTarget).toBeLessThan(base.onTarget)
    expect(f.marks).toContainEqual([source.id, id, true, true])
    source.onPitch = false
    f.marks.length = 0
    f.shot(k, header)
    expect(f.marks.some(([, skill]) => skill === id)).toBe(false)
  })

  it('同一动作同类减益取最强，不按装备件数相加，也不消耗比赛随机流', () => {
    const f = setup(), k = f.kernel()
    Object.assign(f.passer, { x: 88, y: 32 }); Object.assign(f.defender, { x: 90, y: 32 })
    const rng = structuredClone(f.state.resultRng)
    equip(f.defender, ['sh_d_header_contact']); const single = f.shot(k, true)
    equip(f.keeper, ['sh_d_gk_header_call']); expect(f.shot(k, true)).toEqual(single)
    expect(f.state.resultRng).toEqual(rng)
  })
})
