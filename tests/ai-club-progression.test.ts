import { describe, expect, it } from 'vitest'
import { recordAIMatchAchievements, syncWorldAIAchievements, unlockedAIAchievementTitles } from '../src/game/achievements.ts'
import { advanceAIClub, createAIClub, equipAICards, grantAISeasonShopBooks, grantAllAISeasonShopBooks, playerCa, reconcileAILegendBookLibraries, seedAIClubs } from '../src/game/ai-club.ts'
import { aiFfpBudgetCap, aiNoDeductionFfpCap, FFP_CHAMPIONS_TIER2_MAX, selectAIFfpCardPlan } from '../src/game/ffp.ts'
import { LEGEND_STAR_BOOK_ID, LEGEND_STAR_EVENT_ID } from '../src/game/data/legend-cup-skill.ts'
import { aiSkillCombatQuality, pickAITrainingBooks, simulateAITrainingSession } from '../src/game/ai-training.ts'
import { applyAiLineupStaminaBudget, applyStaminaBudgetGuardrail, countStarterStaminaSkills, isMatchStaminaSkill } from '../src/game/ai-tactics.ts'
import { untrainedPlayer } from '../src/game/cards.ts'
import { LEGEND_SKILL_IDS } from '../src/game/data/legend-skills.ts'
import { isMainAttr } from '../src/game/scale.ts'
import { skillCategory } from '../src/game/skill-categories.ts'
import { ALL_ATTRIBUTES } from '../src/game/types.ts'
import { achievementCeilingBonusFromClaims } from '../src/game/data/achievement-rewards.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { createMatchRecord, teamInputFromAI } from '../src/game/match/setup.ts'
import { awardAISeasonCup, backfillAISeasonCupBooks } from '../src/game/season-cup-rewards.ts'
import { shopCatalog } from '../src/game/shop.ts'
import { refreshAILineup } from '../src/game/squad.ts'
import { createInitialGame } from '../src/game/state.ts'
import { buildOwnerlessTeams, computeWorldTable, createOwnerlessWorld, rolloverOwnerlessTeams } from '../src/game/world.ts'

const elite = { id: 'ai_01', tier: 'champions' } as const
const legends = new Set<string>(LEGEND_SKILL_IDS)

it.each([
  { seasonIndex: 3, cap: 150_000, fansAfterRound: 150_000 },
  { seasonIndex: 4, cap: 500_000, fansAfterRound: 150_890 },
])('S$seasonIndex AI 经营结算使用当季球迷上限', ({ seasonIndex, cap, fansAfterRound }) => {
  const club = { id: 'd2_20', tier: 'division2' } as const
  const state = createAIClub(club, 16)
  state.economy.fans = 149_990
  advanceAIClub(state, club, undefined, 1, 16, false, seasonIndex)
  expect(state.economy.fans).toBe(fansAfterRound)

  state.economy.fans = cap - 10
  advanceAIClub(state, club, undefined, 1, 16, false, seasonIndex)
  expect(state.economy.fans).toBe(cap)
})

describe('AI 赛季技能书', () => {
  it('旧档补齐当季传奇书，按球队和赛季确定性发放，跳过真人和低级联赛', () => {
    const club = createAIClub(elite, 16)
    grantAISeasonShopBooks(club, elite, 16, 1)
    expect(club.books?.some((b) => legends.has(b.id))).toBe(false)
    // 旧版已经领过商店金书，不影响独立补发。
    club.booksSeason = 2
    const restored = structuredClone(club)
    expect(grantAISeasonShopBooks(club, elite, 16, 2)).toBe(1)
    expect(grantAISeasonShopBooks(restored, elite, 16, 2)).toBe(1)
    expect(club.books).toEqual(restored.books)
    expect(club.books?.filter((b) => legends.has(b.id))).toEqual([expect.objectContaining({ tier: 'gold' })])
    expect(grantAISeasonShopBooks(club, elite, 16, 2)).toBe(0)
    grantAISeasonShopBooks(club, elite, 16, 3)
    expect(club.books?.filter((b) => b.tier === 'rainbow')).toEqual([expect.objectContaining({ id: expect.stringMatching(/^lg_/) })])
    expect(new Set(club.books?.map((b) => b.id)).size).toBe(club.books!.length)

    const { world } = createOwnerlessWorld(16, 0)
    world.seasonIndex = 3
    const lower = world.clubs.find((c) => c.tier === 'division1')!
    const states = { [elite.id]: createAIClub(elite, 16), [lower.id]: createAIClub(lower, 16) }
    grantAllAISeasonShopBooks(world, states, 16, { [elite.id]: 'coach' })
    expect(states[elite.id].books).toBeUndefined()
    expect(states[lower.id].books?.every((book) => !legends.has(book.id) && book.tier === 'gold')).toBe(true)
  })

  it('传奇杯冠军彩书升级同名旧书，重复结算或历史补发不重复入库、补发不重发金币', () => {
    const ai = createAIClub(elite, 16)
    const book = { id: 'lg_legend_star', tier: 'rainbow' } as const
    ai.books = [{ ...book, tier: 'gold' }]
    awardAISeasonCup(ai, 'legend', 'final', 2, true)
    const balance = ai.economy.balance
    awardAISeasonCup(ai, 'legend', 'final', 2, true)
    expect(ai.economy.balance).toBe(balance)
    expect(ai.books).toEqual([book])
    awardAISeasonCup(ai, 'legend', 'next-final', 3, true)
    expect(ai.books).toEqual([book])

    const legacy = { ...ai, books: [] }
    const oldBalance = legacy.economy.balance
    expect(backfillAISeasonCupBooks(legacy)).toBe(true)
    expect(backfillAISeasonCupBooks(legacy)).toBe(false)
    expect(legacy.economy.balance).toBe(oldBalance)
    expect(legacy.books).toEqual([book])
  })
})

describe('豪门 AI 战术与成就', () => {
  it('按队风和槽位分工，并让整步比赛也执行喊话和继承替补偏好', () => {
    const game = createInitialGame(42)
    const counter = game.aiTeams.find((t) => t.id === 'ai_02')!
    const possession = game.aiTeams.find((t) => t.id === 'ai_03')!
    const ordinary = { ...game.aiTeams.find((t) => t.id === 'ai_20')!, id: 'd1_20' }
    expect(possession.lineup.slotPreferences?.gk).toEqual({ gkDistribution: -1 })
    expect(Object.values(possession.lineup.slotPreferences ?? {}).some((pref) => pref?.shoot === -1)).toBe(true)
    expect(Object.values(counter.lineup.slotPreferences ?? {}).some((pref) => pref?.passRisk === 2)).toBe(true)
    expect(Object.values(counter.lineup.slotPreferences ?? {}).some((pref) => pref?.forwardRun === 2)).toBe(true)
    expect(ordinary.lineup.autoShout).toBeUndefined()
    const managed = structuredClone(counter)
    delete managed.lineup.autoShout
    delete managed.lineup.slotPreferences
    const managedInput = teamInputFromAI(managed, undefined, { aiCoach: true, preserveLineupTactics: true })
    expect(managedInput.autoShout).toBeUndefined()
    expect(managedInput.slotPreferences).toBeUndefined()
    refreshAILineup(counter)
    expect(refreshAILineup(counter)).toBe(false)

    const input = structuredClone(teamInputFromAI(counter))
    const engine = new MatchEngine({ seed: 42, home: input, away: teamInputFromAI(ordinary), knockout: false, durationSeconds: 90, rulesVersion: 2 })
    const home = engine.state.teams[0]
    expect(home.autoShout).toBe(true)
    const starter = home.players.find((p) => p.actionPreferences?.forwardRun === 2)!
    expect(engine.substitute(starter.id, home.bench.find((p) => p.position !== 'GK')!.id).ok).toBe(true)
    expect(home.players.find((p) => p.slotId === starter.slotId)?.actionPreferences).toEqual(starter.actionPreferences)
    engine.state.half = 2
    engine.state.clock = 70
    engine.step()
    expect(home.shoutHistory?.[0]?.auto).toBe(true)
    expect(engine.state.teams[1].shoutHistory).toBeUndefined()
  })

  it('从公开战绩与真实经营补齐成就，自动领奖且跨赛季不重复累计', () => {
    const { world } = createOwnerlessWorld(18, 0)
    const division = world.divisions.find((d) => d.tier === 'champions')!
    const ai = createAIClub(elite, 18)
    const other = division.clubIds!.find((id) => id !== elite.id)!
    const owned = createAIClub({ ...elite, id: other }, 18)
    const states = { [elite.id]: ai, [other]: owned }
    const owners = { [other]: 'coach' }
    ai.trained = 30
    for (const f of division.fixtures) {
      f.played = true
      f.score = f.homeId === elite.id ? { home: 5, away: 0 } : f.awayId === elite.id ? { home: 0, away: 5 } : { home: 0, away: 0 }
      if (f.homeId === elite.id || f.awayId === elite.id) f.scorers = [{ playerId: 'finisher', name: '前锋', teamId: elite.id, goals: 5 }]
    }
    division.table = computeWorldTable(division.clubIds!, division.fixtures, new Map())
    division.finished = true
    division.champion = elite.id
    awardAISeasonCup(ai, 'legend', 'final', 1, true)
    expect(syncWorldAIAchievements(world, states, undefined, 1000, owners)).toBe(true)
    expect(owned.achievements).toBeUndefined()
    expect(ai.achievements?.claimed).toMatchObject({ cards_30: { claimedAt: 1000 }, trophy_1: { claimedAt: 1000 } })
    expect(ai.achievementShopPoints).toBeGreaterThan(0)
    expect(ai.youthEliteGuidanceTickets).toBe(1)
    expect(ai.cosmetics?.unlockedTitles).toContain('feat_champions_title')
    expect(unlockedAIAchievementTitles(ai)).toContain('欧陆之巅')
    expect(unlockedAIAchievementTitles(ai)).not.toContain('挑战传奇')
    expect(achievementCeilingBonusFromClaims(ai.achievements?.claimed)).toBe(250)
    const restored = structuredClone(states)
    expect(syncWorldAIAchievements(world, restored, undefined, 2000, owners)).toBe(false)
    expect(restored).toEqual(states)

    world.seasonIndex = division.index = 2
    division.finished = false
    division.table.find((row) => row.teamId === elite.id)!.won = 2
    syncWorldAIAchievements(world, restored, undefined, 2000, owners)
    expect(restored[elite.id].achievements?.bestProgress?.league_wins_30).toBe(40)
  })

  it('正式比赛按 AI 自己的主客视角记录单场成就', () => {
    const game = createInitialGame(42)
    const [home, away] = game.aiTeams
    const engine = new MatchEngine({ seed: 42, home: teamInputFromAI(home), away: teamInputFromAI(away), knockout: false })
    engine.state.score = { home: 0, away: 1 }
    engine.state.stats.away.redCards = 1
    const record = createMatchRecord(game, engine.state, { isLeague: true, homeAway: 'home', opponentId: away.id, opponentName: away.name, seed: 42 })
    expect(record.result).toBe('loss')
    const ai = createAIClub(elite, 42)
    recordAIMatchAchievements(ai, away.id, record, 1000)
    expect(ai.achievements?.unlocked?.feat_red_card_win).toBe(1000)
    expect(ai.books).toContainEqual({ id: 'sh_counter_press', tier: 'rainbow' })
    const duplicate = createAIClub(elite, 42)
    duplicate.books = [{ id: 'sh_counter_press', tier: 'rainbow' }]
    recordAIMatchAchievements(duplicate, away.id, record, 1000)
    expect(duplicate.youthRefreshTickets).toBe(1)
  })

  it('无杯赛上限时仍保留传奇教练/成就/突破书带来的 1500+ 属性，换季与重装不回砍 CA', () => {
    const { world } = createOwnerlessWorld(7, 0)
    const aiClubs = seedAIClubs(world, 7)
    const teams = buildOwnerlessTeams(world, 7, aiClubs)
    const club = world.clubs.find((c) => c.id === 'ai_01')!
    const team = teams[club.id]
    const st = aiClubs[club.id]
    st.economy = { ...st.economy, stadium: 25, academy: 25, medical: 25, psychology: 25, tactics: 25, shop: 25, sponsor: 25, balance: 20_000_000 }
    st.achievements = {
      version: 1,
      claimed: { feat_league_streak_5: { claimedAt: 1 }, feat_league_streak_10: { claimedAt: 1 } },
      unlocked: {},
    }
    expect(st.cupCeilingClaims).toBeUndefined()
    grantAISeasonShopBooks(st, club, 7, 1)
    grantAISeasonShopBooks(st, club, 7, 2)
    advanceAIClub(st, club, team, 38, 700, true, 3, 7)

    const over1500 = team.players.filter((p) => Object.values(p.attrs).some((v) => v > 1500.5))
    expect(over1500.length).toBeGreaterThan(0)
    team.players.forEach((p, slot) => {
      const card = st.cards[String(slot)]
      expect(playerCa(p)).toBeCloseTo(card.rating, 2)
    })

    // 带 lg_ceiling_break 的卡在无杯赛、无传奇教练俱乐部中也不被砍回 1500
    const noCoachPlayer = structuredClone(team.players.find((p) => p.positions.GK === 0)!)
    const noCoachState = createAIClub({ id: 'd1_01', tier: 'division1' }, 9)
    const highAttrs = { ...noCoachPlayer.attrs, shooting: 1740, passing: 1680 }
    const highCa = playerCa({ ...noCoachPlayer, attrs: highAttrs })
    noCoachState.cards['0'] = {
      rating: highCa,
      attrs: highAttrs,
      skills: ['lg_ceiling_break'],
      skillTiers: { lg_ceiling_break: 'rainbow' },
      owner: `${noCoachPlayer.id}|${noCoachPlayer.enName}`,
    }
    expect(equipAICards(noCoachState, [noCoachPlayer], 'd1_01')).toBe(true)
    expect(noCoachPlayer.attrs.shooting).toBe(1740)
    expect(playerCa(noCoachPlayer)).toBeCloseTo(highCa, 2)

    // 换季重建后依然保留 1500+ 属性
    world.seasonIndex = 2
    const nextTeams = rolloverOwnerlessTeams(world, 7, teams, aiClubs)
    expect(nextTeams[club.id].players.some((p) => Object.values(p.attrs).some((v) => v > 1500.5))).toBe(true)
  })

  it('AI 选书在 S1–S2 仍优先《上限突破》与成长型传奇彩书，遵守辅助槽上限与位置匹配', () => {
    const team = createInitialGame(12).aiTeams[0]
    const striker = untrainedPlayer(team.players.find((p) => p.positions.ST >= 80 || p.positions.W >= 80)!)
    const shopGold = shopCatalog(1, 3)
      .filter((b) => b.category === 'main' && b.scope === 'field')
      .map((b) => ({ id: b.id, tier: 'gold' as const }))
    const clubBooks = [
      ...shopGold,
      { id: 'lg_ceiling_break' as const, tier: 'rainbow' as const },
      { id: 'lg_technical_gift' as const, tier: 'rainbow' as const },
      { id: 'lg_physical_gift' as const, tier: 'rainbow' as const },
      { id: 'lg_drill_master' as const, tier: 'rainbow' as const },
      { id: 'lg_fast_learner' as const, tier: 'rainbow' as const },
      { id: 'lg_recovery_pro' as const, tier: 'rainbow' as const },
    ]
    // 第 1–2 赛季只有 4 个书槽，且还未向实战书倾斜：成长/突破书优先占槽。
    const picked = pickAITrainingBooks(striker, clubBooks, 2, 123)
    const ids = picked.map((b) => b.id)
    expect(picked).toHaveLength(4)
    expect(ids).toContain('lg_ceiling_break')
    const growth = ['lg_technical_gift', 'lg_physical_gift', 'lg_drill_master', 'lg_fast_learner', 'lg_recovery_pro']
    expect(ids.filter((id) => growth.includes(id)).length).toBeGreaterThanOrEqual(3)
    const auxCount = picked.filter((b) => ['lg_drill_master', 'lg_fast_learner', 'lg_recovery_pro'].includes(b.id)).length
    expect(auxCount).toBeLessThanOrEqual(2)
  })

  it('S3 起高阶配书限纯成长书占比：保留《上限突破》并把书槽让给位置匹配实战书', () => {
    const team = createInitialGame(12).aiTeams[0]
    const striker = untrainedPlayer(team.players.find((p) => p.positions.ST >= 80 || p.positions.W >= 80)!)
    const shopGold = shopCatalog(1, 3)
      .filter((b) => b.category === 'main' && b.scope === 'field')
      .map((b) => ({ id: b.id, tier: 'gold' as const }))
    const clubBooks = [
      ...shopGold,
      { id: 'lg_ceiling_break' as const, tier: 'rainbow' as const },
      { id: 'lg_technical_gift' as const, tier: 'rainbow' as const },
      { id: 'lg_physical_gift' as const, tier: 'rainbow' as const },
      { id: 'lg_drill_master' as const, tier: 'rainbow' as const },
      { id: 'lg_fast_learner' as const, tier: 'rainbow' as const },
      { id: 'lg_recovery_pro' as const, tier: 'rainbow' as const },
    ]
    const growth = ['lg_technical_gift', 'lg_physical_gift', 'lg_drill_master', 'lg_fast_learner', 'lg_recovery_pro']
    for (const seasonIndex of [3, 4]) {
      const picked = pickAITrainingBooks(striker, clubBooks, seasonIndex, 123)
      const ids = picked.map((b) => b.id)
      expect(picked, `season ${seasonIndex}`).toHaveLength(5)
      // 仍有突破价值的《上限突破》保留；纯成长书（不含突破）最多占 2 槽。
      expect(ids, `season ${seasonIndex}`).toContain('lg_ceiling_break')
      expect(ids.filter((id) => growth.includes(id)).length, `season ${seasonIndex}`).toBeLessThanOrEqual(2)
      // 剩余书槽让给位置匹配的实战书（商店主技能书），不再被纯成长书挤满。
      expect(picked.filter((b) => !b.id.startsWith('lg_')).length, `season ${seasonIndex}`).toBeGreaterThanOrEqual(2)
      // 辅助槽上限保持不变。
      expect(picked.filter((b) => ['lg_drill_master', 'lg_fast_learner', 'lg_recovery_pro'].includes(b.id)).length, `season ${seasonIndex}`).toBeLessThanOrEqual(2)
    }
  })

  it('S3/S4 优先实战型传奇彩书：保留被动彩书与《上限突破》，纯成长书不再挤满书槽', () => {
    const team = createInitialGame(12).aiTeams[0]
    const striker = untrainedPlayer(team.players.find((p) => p.positions.ST >= 80 || p.positions.W >= 80)!)
    const shopGold = shopCatalog(1, 3)
      .filter((b) => b.category === 'main' && b.scope === 'field')
      .map((b) => ({ id: b.id, tier: 'gold' as const }))
    const clubBooks = [
      ...shopGold,
      { id: 'lg_legend_star' as const, tier: 'rainbow' as const },
      { id: 'lg_ceiling_break' as const, tier: 'rainbow' as const },
      { id: 'lg_technical_gift' as const, tier: 'rainbow' as const },
      { id: 'lg_drill_master' as const, tier: 'rainbow' as const },
      { id: 'lg_fast_learner' as const, tier: 'rainbow' as const },
      { id: 'lg_clutch' as const, tier: 'rainbow' as const },
      { id: 'lg_super_long_shot' as const, tier: 'rainbow' as const },
    ]
    const growth = ['lg_technical_gift', 'lg_drill_master', 'lg_fast_learner']
    for (const seasonIndex of [3, 4]) {
      const picked = pickAITrainingBooks(striker, clubBooks, seasonIndex, 123)
      const ids = picked.map((b) => b.id)
      expect(picked, `season ${seasonIndex}`).toHaveLength(5)
      // 被动彩书与《上限突破》仍保留。
      expect(ids, `season ${seasonIndex}`).toContain('lg_legend_star')
      expect(ids, `season ${seasonIndex}`).toContain('lg_ceiling_break')
      // 实战型传奇彩书优先占槽。
      expect(ids, `season ${seasonIndex}`).toContain('lg_clutch')
      expect(ids, `season ${seasonIndex}`).toContain('lg_super_long_shot')
      // 纯成长书最多 1 本补位（被动/突破/实战各一之后剩下的槽）。
      expect(ids.filter((id) => growth.includes(id)).length, `season ${seasonIndex}`).toBeLessThanOrEqual(1)
    }
    // 第 1–2 赛季不倾斜：成长书仍按旧优先级占槽。
    const earlyIds = pickAITrainingBooks(striker, clubBooks, 2, 123).map((b) => b.id)
    expect(earlyIds).toContain('lg_ceiling_break')
    expect(earlyIds.filter((id) => growth.includes(id)).length).toBeGreaterThanOrEqual(2)
  })

  it('主属性接近可用上限时即使早期赛季也优先实战书；辅助槽上限保持不变', () => {
    const team = createInitialGame(12).aiTeams[0]
    const striker = untrainedPlayer(team.players.find((p) => p.positions.ST >= 80 || p.positions.W >= 80)!)
    const gk = striker.positions.GK > 0
    for (const key of ALL_ATTRIBUTES) {
      if (isMainAttr(key, gk)) striker.attrs[key] = Math.round(striker.ceilings[key] * 0.92)
    }
    const shopGold = shopCatalog(1, 3)
      .filter((b) => b.category === 'main' && b.scope === 'field')
      .map((b) => ({ id: b.id, tier: 'gold' as const }))
    const clubBooks = [
      ...shopGold,
      { id: 'lg_legend_star' as const, tier: 'rainbow' as const },
      { id: 'lg_technical_gift' as const, tier: 'rainbow' as const },
      { id: 'lg_physical_gift' as const, tier: 'rainbow' as const },
      { id: 'lg_clutch' as const, tier: 'rainbow' as const },
      { id: 'lg_super_long_shot' as const, tier: 'rainbow' as const },
    ]
    // S2 但主属性已接近上限：实战型传奇书优先于纯成长书。
    const picked = pickAITrainingBooks(striker, clubBooks, 2, 123)
    const ids = picked.map((b) => b.id)
    expect(ids).toContain('lg_clutch')
    expect(ids).toContain('lg_super_long_shot')
    expect(ids.filter((id) => ['lg_technical_gift', 'lg_physical_gift'].includes(id)).length).toBeLessThanOrEqual(1)

    // S4 下辅助类实战书仍受 maxAux 约束。
    const auxBooks = [
      ...shopGold,
      { id: 'lg_legend_star' as const, tier: 'rainbow' as const },
      { id: 'lg_ceiling_break' as const, tier: 'rainbow' as const },
      { id: 'lg_halftime_recovery' as const, tier: 'rainbow' as const },
      { id: 'lg_marathon' as const, tier: 'rainbow' as const },
      { id: 'lg_stamina_regen' as const, tier: 'rainbow' as const },
      { id: 'lg_technical_gift' as const, tier: 'rainbow' as const },
      { id: 'lg_physical_gift' as const, tier: 'rainbow' as const },
    ]
    const lateAux = pickAITrainingBooks(striker, auxBooks, 4, 123)
    const auxPicked = lateAux.filter((b) => skillCategory(b.id) === 'auxiliary')
    expect(lateAux).toHaveLength(5)
    expect(auxPicked.length).toBeLessThanOrEqual(2)
    expect(auxPicked.map((b) => b.id)).toContain('lg_halftime_recovery')
    expect(lateAux.map((b) => b.id)).toContain('lg_ceiling_break')
  })

  it('体能预算护栏阻止零续航 AI 强开高速高压，并在续航充足时放行原战术', () => {
    const low = applyStaminaBudgetGuardrail({ attack: 'wing', passing: 'mixed', tempo: 'fast', line: 'high', press: 'high' }, 1)
    expect(low.adjusted).toBe(true)
    expect(low.tactics.tempo).toBe('normal')
    expect(low.tactics.press).toBe('mid')

    const directCounter = applyStaminaBudgetGuardrail({ attack: 'balanced', passing: 'direct', tempo: 'fast', line: 'low', press: 'high' }, 3)
    expect(directCounter.adjusted).toBe(true)
    expect(directCounter.tactics.tempo).toBe('fast')
    expect(directCounter.tactics.press).toBe('mid')

    const rich = applyStaminaBudgetGuardrail({ attack: 'wing', passing: 'mixed', tempo: 'fast', line: 'high', press: 'high' }, 8)
    expect(rich.adjusted).toBe(false)
    expect(rich.tactics).toEqual({ attack: 'wing', passing: 'mixed', tempo: 'fast', line: 'high', press: 'high' })

    const game = createInitialGame(19)
    const team = structuredClone(game.aiTeams[0])
    for (const p of team.players) p.skills = ['lg_chip']
    team.lineup.tactics = { attack: 'wing', passing: 'mixed', tempo: 'fast', line: 'mid', press: 'high' }
    expect(countStarterStaminaSkills(team.players, team.lineup)).toBe(0)
    expect(applyAiLineupStaminaBudget(team.lineup, team.players)).toBe(true)
    expect(team.lineup.tactics.tempo).toBe('normal')
  })

  it('高阶 AI 传奇书库对标与存量技能重训：补足续航传奇书、不赠免费 CA 且严格幂等', () => {
    const { world } = createOwnerlessWorld(77, 0)
    world.seasonIndex = 7
    const states = seedAIClubs(world, 77)
    const champ = world.clubs.find((c) => c.tier === 'champions')!
    const state = states[champ.id]
    state.economy = { ...state.economy, stadium: 25, academy: 25, medical: 25, shop: 25, sponsor: 25, psychology: 25, tactics: 25 }
    grantAllAISeasonShopBooks(world, states, 77)

    const team = structuredClone(createInitialGame(77).aiTeams[0])
    team.id = champ.id
    team.tier = 'champions'
    const starterIds = new Set(team.lineup.starters.map((s) => s.playerId))
    const preCas = new Map<string, number>()
    for (let slot = 0; slot < team.players.length; slot++) {
      const p = team.players[slot]
      if (p.positions.GK > 0 || !starterIds.has(p.id)) continue
      for (const key of ALL_ATTRIBUTES) {
        if (isMainAttr(key, false)) p.attrs[key] = Math.max(p.attrs[key], 1300)
        else p.attrs[key] = Math.max(p.attrs[key], 28)
      }
      p.baseSkills = []
      p.skills = ['lg_chip', 'lg_diving_header']
      p.skillTiers = { lg_chip: 'rainbow', lg_diving_header: 'rainbow' }
      const ca = playerCa(p)
      preCas.set(p.id, ca)
      state.cards[String(slot)] = {
        rating: ca,
        attrs: { ...p.attrs },
        skills: [...p.skills],
        skillTiers: { ...p.skillTiers },
        owner: `${p.id}|${p.enName}`,
      }
    }

    const cb = team.players.find((p) => p.positions.CB >= 80)!
    expect(aiSkillCombatQuality('lg_marathon', 'CB')).toBeGreaterThan(aiSkillCombatQuality('lg_chip', 'CB'))

    const res1 = reconcileAILegendBookLibraries(world, states, { [champ.id]: team }, 77)
    expect(res1.clubsWithBooks).toBeGreaterThan(0)
    const ownedStaminaBooks = (state.books ?? []).filter((b) => isMatchStaminaSkill(b.id) && b.id.startsWith('lg_'))
    expect(ownedStaminaBooks.length).toBeGreaterThanOrEqual(4)
    expect(res1.playersRefreshed).toBeGreaterThan(0)

    // CA 属性绝不免费增长
    for (const [id, oldCa] of preCas) {
      const p = team.players.find((x) => x.id === id)!
      expect(playerCa(p)).toBeCloseTo(oldCa, 3)
    }

    // 同赛季二次调用完全幂等
    const res2 = reconcileAILegendBookLibraries(world, states, { [champ.id]: team }, 77)
    expect(res2.clubsWithBooks).toBe(0)
    expect(res2.playersRefreshed).toBe(0)
  })

  it('财团俱乐部不被压死在 FFP 1 档，各级别均可放开到不扣分红线内配卡', () => {
    // 冠联财团：即便现金掉到 1500 万（普通队会被压回 1 档 97.5 万），仍保持 2 档满额 165 万（无扣分红线）
    expect(aiFfpBudgetCap('champions', 15_000_000, undefined, { tycoonActive: false })).toBe(975_000)
    expect(aiFfpBudgetCap('champions', 15_000_000, undefined, { tycoonActive: true })).toBe(FFP_CHAMPIONS_TIER2_MAX)
    expect(aiFfpBudgetCap('champions', 90_000_000, undefined, { tycoonActive: true })).toBe(FFP_CHAMPIONS_TIER2_MAX)

    // 甲级 / 先锋财团：甲级与先锋无扣分红线，现金健康时不受 1 档/常规 2 档封顶限制
    expect(aiFfpBudgetCap('division1', 9_500_000, undefined, { tycoonActive: false })).toBe(450_000)
    expect(aiFfpBudgetCap('division1', 9_500_000, undefined, { tycoonActive: true })).toBe(aiNoDeductionFfpCap('division1'))
    expect(aiFfpBudgetCap('division2', 4_000_000, undefined, { tycoonActive: false })).toBe(200_000)
    expect(aiFfpBudgetCap('division2', 4_000_000, undefined, { tycoonActive: true })).toBe(aiNoDeductionFfpCap('division2'))

    // 实战配卡验证：冠联财团在 1500 万现金下不会被压回 1 档，保留高 CA 阵容
    const game = createInitialGame(91)
    const team = structuredClone(game.aiTeams[0])
    const cardMap: Record<string, { rating: number; attrs: typeof team.players[number]['attrs'] }> = {}
    team.players.forEach((p, idx) => {
      if (p.positions.GK === 0) {
        for (const key of ALL_ATTRIBUTES) {
          if (isMainAttr(key, false)) p.attrs[key] = 1520
          else p.attrs[key] = 32
        }
      }
      cardMap[String(idx)] = { rating: playerCa(p), attrs: { ...p.attrs } }
    })
    const nonTycoonPlan = selectAIFfpCardPlan({
      players: team.players,
      cardMap,
      clubId: team.id,
      tier: 'champions',
      seasonIndex: 7,
      round: 10,
      balance: 15_000_000,
      lineup: team.lineup,
      tycoonActive: false,
    })
    const tycoonPlan = selectAIFfpCardPlan({
      players: team.players,
      cardMap,
      clubId: team.id,
      tier: 'champions',
      seasonIndex: 7,
      round: 10,
      balance: 15_000_000,
      lineup: team.lineup,
      tycoonActive: true,
    })
    const nonTycoonKept = [...nonTycoonPlan.values()].filter((v) => v === 'keep').length
    const tycoonKept = [...tycoonPlan.values()].filter((v) => v === 'keep').length
    expect(tycoonKept).toBeGreaterThanOrEqual(nonTycoonKept)
  })

  it('AI 持有《传奇之星》时在拥有多本高分续航传奇书下仍必带入书槽并正常触发彩色事件', () => {
    const team = structuredClone(createInitialGame(88).aiTeams[0])
    const starter = untrainedPlayer(team.players.find((p) => p.positions.GK === 0)!)
    const clubBooks = [
      { id: LEGEND_STAR_BOOK_ID, tier: 'rainbow' as const },
      { id: 'lg_marathon' as const, tier: 'rainbow' as const },
      { id: 'lg_second_half_legs' as const, tier: 'rainbow' as const },
      { id: 'lg_stamina_regen' as const, tier: 'rainbow' as const },
      { id: 'lg_second_win' as const, tier: 'rainbow' as const },
      { id: 'lg_press_machine' as const, tier: 'rainbow' as const },
      { id: 'lg_slide_tackle' as const, tier: 'rainbow' as const },
      { id: 'lg_vision_master' as const, tier: 'rainbow' as const },
    ]
    const picked = pickAITrainingBooks(starter, clubBooks, 7, 2026)
    expect(picked).toHaveLength(5)
    expect(picked[0].id).toBe(LEGEND_STAR_BOOK_ID)

    const maxEco = { stadium: 25, academy: 25, medical: 25, shop: 25, sponsor: 25, psychology: 25, tactics: 25 }
    let totalStarEvents = 0
    for (let s = 1; s <= 12; s++) {
      const sess = simulateAITrainingSession(starter, s * 41, maxEco, 7, 0, team.players, clubBooks)
      expect(sess.completed).toBe(true)
      expect(sess.books?.some((b) => b.id === LEGEND_STAR_BOOK_ID)).toBe(true)
      totalStarEvents += sess.eventCounts?.[LEGEND_STAR_EVENT_ID] ?? 0
    }
    expect(totalStarEvents).toBeGreaterThan(0)
  })
})
