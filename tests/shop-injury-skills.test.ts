import { describe, expect, it } from 'vitest'
import {
  SHOP_INJURY_AUX_IDS,
  SHOP_INJURY_AUX_SKILLS,
  SHOP_INJURY_FIRST_SEASON,
  isShopInjuryAuxSkill,
} from '../src/game/data/shop-injury-skills.ts'
import { SKILLS, canLearnSkill, skillCategory } from '../src/game/data/skills.ts'
import { skillEffectText } from '../src/game/data/skill-effects.ts'
import { injuryRisk } from '../src/game/injury.ts'
import { addLegendBook } from '../src/game/legend-books.ts'
import { bookRequirementText, canChooseTrainingBook } from '../src/game/legend-learning.ts'
import { awardLeagueBookDrops } from '../src/game/league-book-drops.ts'
import { MatchRatings } from '../src/game/match/ratings.ts'
import { SettlementKernel } from '../src/game/match/resolution.ts'
import type { MatchState } from '../src/game/match/types.ts'
import { buildMatchTeam } from '../src/game/match/team.ts'
import { teamInputFromAI, teamInputFromLineup } from '../src/game/match/setup.ts'
import { PesSettlement, DEFAULT_TUNING } from '../src/game/pes/settle.ts'
import { SHOP_BOOK_PRICE, buyShopBook, shopCatalog } from '../src/game/shop.ts'
import { createInitialGame } from '../src/game/state.ts'
import type { SkillId, SkillTier } from '../src/game/types.ts'
import { derivedRng } from '../src/game/rng.ts'

function equip(player: MatchState['teams'][number]['players'][number], skills: SkillId[], tier: SkillTier = 'gold') {
  player.skills = skills
  player.skillTiers = Object.fromEntries(skills.map((id) => [id, tier]))
}

function setupKernel(legacyRules = false) {
  const game = createInitialGame(18)
  const homeInput = teamInputFromLineup(game.roster, game.lineup, { id: 'player', name: 'Home', color: '#fff', accent: '#000' })
  const awayInput = teamInputFromAI(game.aiTeams[0])
  const home = buildMatchTeam(homeInput, 'home')
  const away = buildMatchTeam(awayInput, 'away')
  const state: MatchState = {
    seed: 18,
    rulesVersion: legacyRules ? 1 : 2,
    step: 0,
    clock: 0,
    durationSeconds: 5400,
    half: 1,
    phase: 'open',
    score: { home: 0, away: 0 },
    teams: [home, away],
    ball: { x: 50, y: 32, ownerId: null, justReceived: false },
    possession: 'home',
    pendingSetPiece: null,
    finished: false,
    offside: false,
    shootout: null,
    log: [],
    commentary: [],
    stats: { home: {} as never, away: {} as never },
    failures: {
      unrecognized: { count: 0, examples: [] },
      misjudged: { count: 0, examples: [] },
      position_timing: { count: 0, examples: [] },
      execution: { count: 0, examples: [] },
    },
    playerFailures: {},
    skillStats: [],
    decisionStats: { recognized: 0, missed: 0, choices: {} },
    instructions: [],
    decisionRng: { state: '0', inc: '1' },
    resultRng: { state: '0', inc: '1' },
    lastGoalBy: null,
  }
  for (const player of [...home.players, ...away.players]) {
    equip(player, [])
    player.traitId = 'iron'
    player.stamina = player.maxStamina
    player.onPitch = true
    player.sentOff = false
  }
  const marks: [string, SkillId, boolean, boolean][] = []
  const ratings = new MatchRatings(() => state, () => state.durationSeconds)
  const kernel = new SettlementKernel(ratings, {
    legacyRules,
    simV2: true,
    markSkill: (player, id, cond, app) => marks.push([player.id, id, cond, app]),
  })
  return { state, home, away, kernel, marks }
}

describe('S5+ 伤病防护辅助技能书', () => {
  it('全部具备合法定义与辅助槽属性，S1–S4 不上架且不可提前兑换/入库/掉落', () => {
    expect(SHOP_INJURY_FIRST_SEASON).toBe(5)
    expect(SHOP_INJURY_AUX_IDS).toHaveLength(5)
    for (const id of SHOP_INJURY_AUX_IDS) {
      expect(isShopInjuryAuxSkill(id)).toBe(true)
      expect(SHOP_INJURY_AUX_SKILLS[id].scope).toBe('any')
      expect(skillCategory(id)).toBe('auxiliary')
      expect(SKILLS[id]).toBeDefined()
      expect(bookRequirementText({ id, tier: 'gold' })).toContain('11')
      expect(skillEffectText(id, 'gold').length).toBeGreaterThan(8)
    }

    // 4 个主技能满槽时仍可学伤病辅助书；辅助满 2 格后受限
    const mains: SkillId[] = ['through_ball', 'safe_pass', 'box_hunter', 'long_shot']
    expect(canLearnSkill(mains, 'sh_aux_severity_cap')).toBe(true)
    expect(canLearnSkill([...mains, 'sh_aux_severity_cap', 'sh_aux_foul_shield'], 'sh_aux_fatigue_shield')).toBe(false)

    // S1–S4 任何赛季货架都不会提前刷出或允许提前领取
    for (const seed of [1, 42, 424242]) {
      for (let season = 1; season < SHOP_INJURY_FIRST_SEASON; season++) {
        const shelf = shopCatalog(seed, season)
        expect(shelf).toHaveLength(12)
        expect(shelf.some((offer) => isShopInjuryAuxSkill(offer.id))).toBe(false)
      }
    }

    const s4Game = createInitialGame(11)
    s4Game.season.index = 4
    if (s4Game.world) s4Game.world.seasonIndex = 4
    s4Game.shop = { points: 500, seasonClaims: {}, peakClaimedStages: [] }
    const player = s4Game.roster.find((p) => !p.positions.GK)!
    for (const id of SHOP_INJURY_AUX_IDS) {
      expect(buyShopBook(s4Game, id).ok).toBe(false)
      expect(addLegendBook(s4Game, id, 'gold')).toBe(false)
    }
    for (let seed = 0; seed < 80; seed++) {
      expect(awardLeagueBookDrops(s4Game, {
        players: [{ ...player, skills: [...SHOP_INJURY_AUX_IDS], skillTiers: Object.fromEntries(SHOP_INJURY_AUX_IDS.map((id) => [id, 'gold'])) }],
        stats: [{ playerId: `home:${player.id}`, sourceId: player.id, side: 'home', minutes: 90 } as never],
        seed,
        label: 's4-locked',
      })).toEqual([])
    }
  })

  it('S5 起进入辅助轮换抽选，可正常兑换入库并用于球员培养', () => {
    const seeds = Array.from({ length: 120 }, (_, i) => i + 1)
    const hitSeed = seeds.find((seed) => shopCatalog(seed, SHOP_INJURY_FIRST_SEASON).some((o) => isShopInjuryAuxSkill(o.id)))
    expect(hitSeed).toBeDefined()

    const game = createInitialGame(hitSeed!)
    game.season.index = SHOP_INJURY_FIRST_SEASON
    if (game.world) game.world.seasonIndex = SHOP_INJURY_FIRST_SEASON
    game.shop = { points: SHOP_BOOK_PRICE, seasonClaims: {}, peakClaimedStages: [] }
    const shelf = shopCatalog(game.seed, SHOP_INJURY_FIRST_SEASON)
    const offer = shelf.find((item) => isShopInjuryAuxSkill(item.id))!
    expect(offer.isDebut).toBe(true)
    const offShelf = SHOP_INJURY_AUX_IDS.find((id) => !shelf.some((item) => item.id === id))!
    expect(buyShopBook(game, offShelf).ok).toBe(false)
    expect(buyShopBook(game, offer.id)).toMatchObject({ ok: true, book: { id: offer.id, tier: 'gold' }, points: 0 })

    const book = game.legendBooks?.find((item) => item.id === offer.id)!
    const player = game.roster[0]
    expect(canChooseTrainingBook(player, book).ok).toBe(true)
  })

  it('疲态防伤、犯规护盾、顺势卸力与随队护航均按各自条件和档位折算受伤概率，旧规则保持中性', () => {
    const { home, kernel, marks } = setupKernel()
    const target = home.players[1]
    const mate = home.players[2]
    const bench = home.bench[0]
    const fullStaminaBase = kernel.injuryOdds(target, 'tackle').risk

    // 1. 疲态防伤：<70% 体力时生效 (-35% / -42% / -49%)
    target.stamina = target.maxStamina * 0.8
    equip(target, ['sh_aux_fatigue_shield'], 'gold')
    expect(kernel.injuryOdds(target, 'tackle').risk).toBeCloseTo(fullStaminaBase)
    expect(marks.at(-1)).toEqual([target.id, 'sh_aux_fatigue_shield', false, false])

    target.stamina = target.maxStamina * 0.5
    equip(target, [])
    const tiredBase = kernel.injuryOdds(target, 'tackle').risk
    for (const [tier, mul] of [['silver', 1], ['gold', 1.2], ['rainbow', 1.4]] as const) {
      equip(target, ['sh_aux_fatigue_shield'], tier)
      expect(kernel.injuryOdds(target, 'tackle').risk).toBeCloseTo(tiredBase * (1 - 0.35 * mul))
    }
    expect(marks.at(-1)).toEqual([target.id, 'sh_aux_fatigue_shield', true, true])

    // 2. 犯规护盾：仅在 foul 时 -45% / -54% / -63%
    target.stamina = target.maxStamina
    for (const [tier, mul] of [['silver', 1], ['gold', 1.2], ['rainbow', 1.4]] as const) {
      equip(target, ['sh_aux_foul_shield'], tier)
      expect(kernel.injuryOdds(target, 'tackle').risk).toBeCloseTo(fullStaminaBase)
      expect(kernel.injuryOdds(target, 'foul').risk).toBeCloseTo(fullStaminaBase * (1 - 0.45 * mul))
    }

    // 3. 顺势卸力：仅在 tackle 时 -35% / -42% / -49%
    for (const [tier, mul] of [['silver', 1], ['gold', 1.2], ['rainbow', 1.4]] as const) {
      equip(target, ['sh_aux_tackle_cushion'], tier)
      expect(kernel.injuryOdds(target, 'foul').risk).toBeCloseTo(fullStaminaBase)
      expect(kernel.injuryOdds(target, 'tackle').risk).toBeCloseTo(fullStaminaBase * (1 - 0.35 * mul))
    }

    // 4. 随队护航：全队光环 -15% / -18% / -21%，不叠加取最高档，离场/替补席/红牌无效
    equip(target, [])
    equip(bench, ['sh_aux_team_med_aura'], 'rainbow')
    bench.onPitch = false
    expect(kernel.injuryOdds(target, 'tackle').risk).toBeCloseTo(fullStaminaBase)

    equip(mate, ['sh_aux_team_med_aura'], 'silver')
    expect(kernel.injuryOdds(target, 'tackle').risk).toBeCloseTo(fullStaminaBase * 0.85)

    // 另一名场上队友带更高档位时不叠加，只取最高金档 (-18%)
    const mate2 = home.players[3]
    equip(mate2, ['sh_aux_team_med_aura'], 'gold')
    expect(kernel.injuryOdds(target, 'tackle').risk).toBeCloseTo(fullStaminaBase * (1 - 0.15 * 1.2))
    mate2.sentOff = true
    expect(kernel.injuryOdds(target, 'tackle').risk).toBeCloseTo(fullStaminaBase * 0.85)

    // 5. 旧规则下新辅助书全部保持中性
    const legacy = setupKernel(true)
    const lt = legacy.home.players[1]
    lt.stamina = lt.maxStamina * 0.4
    const lBase = legacy.kernel.injuryOdds(lt, 'foul').risk
    equip(lt, ['sh_aux_fatigue_shield', 'sh_aux_foul_shield', 'sh_aux_team_med_aura'], 'rainbow')
    expect(legacy.kernel.injuryOdds(lt, 'foul').risk).toBeCloseTo(lBase)
  })

  it('重伤化轻保护 ≥6 天重伤并封顶 18/15/12 天，犯规护盾同步缩短犯规致伤天数且兼容伤病韧性', () => {
    const { home, kernel, marks } = setupKernel()
    const target = home.players[1]
    const fixedRng = (tierRoll: number, spanRoll: number) => ({
      int: (max: number) => (max === 100 ? tierRoll : spanRoll),
    })

    // 轻伤 (tierRoll=0, spanRoll=3 => 4 天)：重伤化轻不干预，标记 false
    equip(target, ['sh_aux_severity_cap'], 'gold')
    expect(kernel.recoveryDays(fixedRng(0, 3), target, 'tackle')).toBe(4)
    expect(marks.at(-1)).toEqual([target.id, 'sh_aux_severity_cap', false, false])

    // 60 天顶格重伤 (tierRoll=99, spanRoll=30 => 30+30=60 天)：银/金/彩均压至封顶 18/15/12 天
    for (const [tier, expected] of [['silver', 18], ['gold', 15], ['rainbow', 12]] as const) {
      equip(target, ['sh_aux_severity_cap'], tier)
      expect(kernel.recoveryDays(fixedRng(99, 30), target, 'tackle')).toBe(expected)
    }

    // 20 天中重伤 (tierRoll=92, spanRoll=5 => 15+5=20 天)：5 + floor(15 * (1 - 0.6)) = 11 天
    equip(target, ['sh_aux_severity_cap'], 'gold')
    expect(kernel.recoveryDays(fixedRng(92, 5), target, 'tackle')).toBe(11)

    // 叠加伤病韧性：先封顶 15 天，再按 silverDays=ceil(15*0.7)=11 做倍率插值（金 ceil(10.2)=11，彩 ceil(9.4)=10）
    equip(target, ['sh_aux_severity_cap', 'injury_resilience'], 'gold')
    expect(kernel.recoveryDays(fixedRng(99, 30), target, 'tackle')).toBe(11)
    target.skillTiers = { sh_aux_severity_cap: 'gold', injury_resilience: 'rainbow' }
    expect(kernel.recoveryDays(fixedRng(99, 30), target, 'tackle')).toBe(10)

    // 犯规护盾（金）：仅 foul 致伤天数额外 -24%（60 天 -> ceil(60 * 0.76) = 46 天；tackle 保持 60 天）
    equip(target, ['sh_aux_foul_shield'], 'gold')
    expect(kernel.recoveryDays(fixedRng(99, 30), target, 'tackle')).toBe(60)
    expect(kernel.recoveryDays(fixedRng(99, 30), target, 'foul')).toBe(46)

    // 验证 PesSettlement 与 injuryRisk 公式衔接正常
    const game = createInitialGame(12)
    const homeInput = teamInputFromLineup(game.roster, game.lineup, { id: 'player', name: 'P', color: '#fff', accent: '#000' })
    const awayInput = teamInputFromAI(game.aiTeams[0])
    const settlement = new PesSettlement({ seed: 12, home: homeInput, away: awayInput, knockout: false, durationSeconds: 900, offside: false })
    const pesPlayer = settlement.game.teams[0].players[1]
    pesPlayer.skills = ['sh_aux_foul_shield']
    pesPlayer.skillTiers = { sh_aux_foul_shield: 'gold' }
    pesPlayer.traitId = 'iron'
    pesPlayer.stamina = pesPlayer.maxStamina
    const expectedFoulRisk = injuryRisk(Number((settlement.settlementKernel.injuryOdds(pesPlayer, 'tackle').risk / (0.012) * 20 - 10).toFixed(0)) || 10, 0, false) * (1 - 0.45 * 1.2)
    expect(DEFAULT_TUNING.injuryRate).toBe(0.25)
    const plainRisk = settlement.settlementKernel.injuryOdds(pesPlayer, 'tackle').risk
    expect(settlement.settlementKernel.injuryOdds(pesPlayer, 'foul').risk).toBeCloseTo(plainRisk * (1 - 0.45 * 1.2))
    expect(expectedFoulRisk).toBeGreaterThan(0)
    // 确保随队护航也在 2D 结算内核中生效
    const pesMate = settlement.game.teams[0].players[2]
    pesMate.skills = ['sh_aux_team_med_aura']
    pesMate.skillTiers = { sh_aux_team_med_aura: 'gold' }
    expect(settlement.settlementKernel.injuryOdds(pesPlayer, 'tackle').risk).toBeCloseTo(plainRisk * (1 - 0.15 * 1.2))
    expect(derivedRng(1, 'noop').int(1)).toBe(0)
  })
})
