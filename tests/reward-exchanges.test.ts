import { afterEach, describe, expect, it, vi } from 'vitest'
import { ACHIEVEMENTS, achievementSummary, claimAchievement, claimAllAchievements, ensureAchievements } from '../src/game/achievements.ts'
import { ACHIEVEMENT_KIT_REWARDS } from '../src/game/data/kit-rewards.ts'
import {
  CLUB_TITLES, KIT_PATTERNS, KIT_TEMPLATES, equipClubCosmetics, publicClubCosmetics,
  unlockClubTitle, unlockKitPattern, unlockNameStyle,
} from '../src/game/club-cosmetics.ts'
import { economyOf } from '../src/game/economy.ts'
import { healMinorInjury, personKey } from '../src/game/injury.ts'
import { buildChatSharedHonors } from '../src/game/chat.ts'
import { chatState, onlineState } from '../src/online.ts'
import { addLegendBook } from '../src/game/legend-books.ts'
import { roundKickoffAt } from '../src/game/season.ts'
import { buyShopItem, ensureShop } from '../src/game/shop.ts'
import { createInitialGame } from '../src/game/state.ts'
import type { ActiveMatchSave } from '../src/game/types.ts'
import { applyYouthAction } from '../src/game/youth-actions.ts'
import { buyYouthGuidance } from '../src/game/youth-guidance.ts'
import { ensureYouth, settleYouth, YOUTH_INTAKE_KEEP, YOUTH_INTAKE_SIZE, YOUTH_WEEK_MS } from '../src/game/youth.ts'
import { preserveRewardAuthority } from '../server/reward-authority.ts'
import { achievementClaimNotice } from '../src/ui/achievement-rewards.ts'
import { clubLook, clubName, crest, styledClubName } from '../src/ui/components.ts'
import { clubRosterPanel } from '../src/ui/club-view.ts'
import { renderAcademy } from '../src/ui/screens/academy.ts'
import { paintKitMarker } from '../src/ui/club-kit.ts'
import { renderChatDrawer, renderChatShareModal } from '../src/ui/screens/chat.ts'
import { renderClub } from '../src/ui/screens/club.ts'
import { renderDetailOverlay } from '../src/ui/screens/overlays.ts'
import { renderShop } from '../src/ui/screens/shop.ts'
import { renderYouth } from '../src/ui/screens/youth.ts'
import { game as originalGame, setGame, ui } from '../src/ui/state.ts'

const now = Date.UTC(2026, 11, 2, 2)
const starterPoints = {
  peak_clear_5: 20, peak_clear_10: 30, legend_win_1: 30, cards_1: 20, facility_lv2: 20, facility_lv3: 40, fans_10k: 40,
}
const fanRewards = {
  league_wins_10: 500, league_wins_30: 1000, tier_division1: 1500, tier_champions: 2500, trophy_1: 1200,
  feat_hat_trick: 400, feat_assist_3: 400, feat_team_5_goals: 500, feat_margin_5: 500, feat_shootout_win: 500,
  feat_gk_saves_8: 500, feat_gk_clean_saves_6: 800, feat_rating_95: 800, feat_season_90_pts: 1500, feat_league_wins_100: 2000,
}
const rainbowBooks = {
  feat_tackle_8: 'sh_mid_destroyer', feat_intercept_8: 'sh_lane_cut', feat_clean_sheet_zero_shots: 'sh_box_defense',
  feat_league_clean_streak_5: 'sh_long_block', feat_underdog_shot_win: 'sh_clean_tackle', feat_possession_70: 'sh_ball_magnet',
  feat_pass_accuracy_90: 'sh_halfspace_pass', feat_red_card_win: 'sh_counter_press',
}
const titleRewards = {
  feat_season_perfect: '无敌是多么寂寞',
  feat_season_invincible: '不败神话', feat_champions_title: '欧陆霸主', feat_season_100_pts: '百分王朝', feat_league_streak_15: '连胜机器',
  feat_legend_all_50: '传奇终结者', peak_clear_100: '百关之王', feat_trophies_5: '五冠豪门', feat_all_facilities_max: '绿茵帝国',
  feat_rating_10: '完美大师', feat_gk_saves_12: '叹息之墙',
}
const patternRewards = {
  feat_season_champion: '金星竖条纹', feat_season_100_goals: '烈焰斜绶带', feat_league_unbeaten_15: '凯旋菱格纹',
  feat_legend_splus_win: '传奇双环纹', feat_rainbow_books_5: '星辰细条纹', feat_peak_80: '荣耀 V 字翼',
}
const eliteRewards = ['youth_promote_1', 'cards_30', 'facility_lv5', 'peak_clear_50', 'feat_squad_ca_600', 'feat_board_grade_s']
const refreshRewards = ['cards_10', 'squad_ca_300', 'squad_ca_450', 'peak_clear_25', 'legend_win_5', 'feat_sub_hero', 'feat_multi_scorers_5', 'feat_shootout_win_5']

function fixture() {
  const game = createInitialGame(8091)
  game.season.fixtures.forEach(fixture => { fixture.played = true })
  ensureShop(game)
  return game
}

function unlockAchievements(game: ReturnType<typeof fixture>, ids: readonly string[]) {
  game.achievements!.unlocked = Object.fromEntries(ids.map(id => [id, now - 1000]))
}

describe('成就兑换配置', () => {
  it('keeps all existing rewards unchanged and adds cosmetics only to empty or new achievements', () => {
    const expected = {
      peak_stage_1_welfare: { money: 1_000_000 },
      feat_league_streak_5: { ceilingBonus: 50 }, feat_league_streak_10: { ceilingBonus: 100 },
      feat_season_player_50_goals: { ceilingBonus: 50 }, feat_five_goals_player: { ceilingBonus: 50 },
      ...Object.fromEntries(Object.entries(starterPoints).map(([id, shopPoints]) => [id, { shopPoints }])),
      ...Object.fromEntries(Object.entries(fanRewards).map(([id, fans]) => [id, { fans }])),
      ...Object.fromEntries(Object.entries(rainbowBooks).map(([achievement, id]) => [achievement, { skillBook: { id, tier: 'rainbow' } }])),
      ...Object.fromEntries(Object.keys(titleRewards).map(id => [id, { clubTitle: id }])),
      ...Object.fromEntries(Object.keys(patternRewards).map(id => [id, { kitPattern: id }])),
      ...Object.fromEntries(eliteRewards.map(id => [id, { youthEliteGuidanceTickets: 1 }])),
      ...Object.fromEntries(refreshRewards.map(id => [id, { youthRefreshTickets: 1 }])),
    }
    expect(Object.fromEntries(ACHIEVEMENTS.filter(def => !ACHIEVEMENT_KIT_REWARDS.has(def.id) && Object.keys(def.reward).length).map(def => [def.id, def.reward]))).toEqual(expected)
    for (const [id, kit] of ACHIEVEMENT_KIT_REWARDS) {
      expect(Object.hasOwn(expected, id)).toBe(false)
      expect(ACHIEVEMENTS.find(def => def.id === id)?.reward).toEqual(kit.kind === 'pattern' ? { kitPattern: kit.id } : { kitDecal: kit.id })
    }
    expect(Object.fromEntries(Object.entries(CLUB_TITLES).map(([id, title]) => [id, title.name]))).toEqual({
      ...titleRewards, legend_ss_clear: '鎏金征服者', legend_sss_clear: '霓虹神话',
    })
    expect(Object.fromEntries(Object.entries(KIT_PATTERNS).filter(([id]) => id.startsWith('feat_')).map(([id, pattern]) => [id, pattern.name]))).toEqual(patternRewards)
  })

  it('grants new inventory and totals via claim-all and keeps all payouts idempotent', () => {
    const game = fixture()
    unlockAchievements(game, ACHIEVEMENTS.map(def => def.id))
    const summary = achievementSummary(game)
    expect(summary).toMatchObject({
      pendingMoney: 1_000_000, pendingShopPoints: 200, pendingCeilingBonus: 250, pendingFans: 14600,
      pendingEliteGuidanceTickets: 6, pendingRefreshTickets: 8, pendingSkillBooks: 8, pendingClubTitles: 11, pendingKitPatterns: 24, pendingKitDecals: 18,
    })
    expect(claimAllAchievements(game, now)).toMatchObject({
      ok: true, money: 1_000_000, shopPoints: 200, fans: 14600, totalCeilingBonus: 250,
      skillBooks: expect.arrayContaining(Object.values(rainbowBooks).map(id => ({ id, tier: 'rainbow' }))),
    })
    expect(game.youthEliteGuidanceTickets).toBe(6)
    expect(game.youthRefreshTickets).toBe(8)
    expect(game.cosmetics?.unlockedTitles).toEqual(expect.arrayContaining(Object.keys(titleRewards)))
    expect(game.cosmetics?.unlockedKitPatterns).toEqual(expect.arrayContaining(Object.keys(patternRewards)))
    expect(claimAllAchievements(game, now).ok).toBe(false)
    expect(claimAchievement(game, 'legend_win_15', now)).toMatchObject({ ok: false, error: '该成就奖励已经领取过了' })
  })

  it('原无奖励的成就可以领取贴花，已领取的档案只修复缺失外观', () => {
    const game = fixture()
    unlockAchievements(game, ['legend_win_15', 'youth_promote_1'])
    expect(achievementSummary(game).pendingKitDecals).toBe(1)
    expect(claimAchievement(game, 'legend_win_15', now)).toMatchObject({ ok: true, kitDecals: ['kd_globe'] })
    expect(game.cosmetics?.unlockedKitDecals).toContain('kd_globe')
    expect(claimAchievement(game, 'youth_promote_1', now)).toMatchObject({ ok: true, kitDecals: [] })
    expect(game.youthEliteGuidanceTickets).toBe(1)
    game.cosmetics!.unlockedKitDecals = []
    ensureAchievements(game, now)
    ensureAchievements(game, now)
    expect(game.cosmetics?.unlockedKitDecals?.filter(id => id === 'kd_globe')).toEqual(['kd_globe'])
    expect(game.youthEliteGuidanceTickets).toBe(1)
  })

  it.each([
    { seasonIndex: 3, cap: 150_000 },
    { seasonIndex: 4, cap: 500_000 },
  ])('S$seasonIndex preserves legacy claims and caps fan rewards while granting other unclaimed rewards', ({ seasonIndex, cap }) => {
    const game = fixture()
    game.season.index = seasonIndex
    game.shop!.points = 700
    unlockAchievements(game, ['feat_tackle_8', 'feat_intercept_8', 'cards_30', 'peak_clear_5', 'feat_hat_trick'])
    const legacy = { claimedAt: now - 2000 }
    game.achievements!.claimed = { cards_30: legacy, peak_clear_5: legacy }
    economyOf(game).fans = cap - 100
    expect(addLegendBook(game, 'sh_mid_destroyer', 'rainbow')).toBe(true)
    expect(addLegendBook(game, 'sh_lane_cut', 'gold')).toBe(true)
    const result = claimAllAchievements(game, now)
    expect(result).toMatchObject({
      ok: true, shopPoints: 40, fans: 100, youthRefreshTickets: 1, youthEliteGuidanceTickets: 0,
      skillBooks: [{ id: 'sh_lane_cut', tier: 'rainbow' }], duplicateSkillBooks: [{ id: 'sh_mid_destroyer', tier: 'rainbow' }],
    })
    if (result.ok) expect(achievementClaimNotice(result).join(' ')).toContain('已折为刷新券')
    expect(economyOf(game).fans).toBe(cap)
    expect(game.shop!.points).toBe(740)
    expect(game.achievements!.claimed.cards_30).toEqual(legacy)
    expect(game.achievements!.claimed.peak_clear_5).toEqual(legacy)
    expect(achievementSummary(game).earnedShopPoints).toBe(170)
    expect(claimAchievement(game, 'cards_30', now).ok).toBe(false)
  })
})

describe('商店兑换与券使用', () => {
  it.each([
    ['youth_refresh_ticket', 'youthRefreshTickets', 150, 4],
    ['minor_injury_heal_ticket', 'minorInjuryHealTickets', 120, 3],
    ['pro_medical_team', 'proMedicalTeamTickets', 300, 1],
  ] as const)('%s has the specified price, cap and season reset', (item, field, price, cap) => {
    const game = fixture()
    game.shop!.points = price - 1
    expect(buyShopItem(game, item).ok).toBe(false)
    expect(game.shop!.seasonItemPurchases).toBeUndefined()
    game.shop!.points = 1000
    const season = game.season.index
    for (let n = 1; n <= cap; n++) {
      expect(buyShopItem(game, item)).toMatchObject({ ok: true, price, points: 1000 - price * n })
      expect(game[field]).toBe(n)
      expect(game.shop!.seasonItemPurchases?.[season][item]).toBe(n)
    }
    expect(buyShopItem(game, item).ok).toBe(false)
    game.season.index++
    expect(buyShopItem(game, item).ok).toBe(true)
    expect(game[field]).toBe(cap + 1)
    expect(game.shop!.seasonItemPurchases?.[season + 1][item]).toBe(1)
  })

  it('regenerates a deterministic full intake using the current recruiting position and preserves signed slots and compensation', () => {
    const game = fixture()
    game.shared = true
    game.season.index = 4
    ensureYouth(game, now)
    const first = now + YOUTH_WEEK_MS
    settleYouth(game, first)
    const intake = game.youth!.intake
    const compensation = structuredClone(intake.candidates.filter(candidate => candidate.compensationId))
    expect(compensation).toHaveLength(2)
    const signed = intake.candidates.find(candidate => !candidate.compensationId)!
    expect(applyYouthAction(game, { action: 'sign', playerId: signed.player.id }, first).ok).toBe(true)
    game.youth!.recruitPosition = 'GK'
    game.economy!.academy = 25
    game.youthRefreshTickets = 2
    const replay = structuredClone(game)
    const oldIds = new Set(intake.candidates.map(candidate => candidate.player.id))
    expect(applyYouthAction(game, { action: 'refresh_intake' }, first + 100).ok).toBe(true)
    expect(applyYouthAction(replay, { action: 'refresh_intake' }, first + 200).ok).toBe(true)
    expect(intake.candidates).toEqual(replay.youth!.intake.candidates)
    expect(intake.candidates.filter(candidate => candidate.compensationId)).toEqual(compensation)
    expect(intake.signed).toEqual([signed.player.id])
    const fresh = intake.candidates.filter(candidate => !candidate.compensationId)
    expect(fresh).toHaveLength(YOUTH_INTAKE_SIZE)
    expect(fresh[0].plan.position).toBe('GK')
    expect(fresh.some(candidate => oldIds.has(candidate.player.id))).toBe(false)
    expect(game.youthRefreshTickets).toBe(1)
    expect(intake.refreshCount).toBe(1)
    expect(applyYouthAction(game, { action: 'refresh_intake' }, first + 200).ok).toBe(true)
    expect(intake.refreshCount).toBe(2)
    expect(intake.candidates).not.toEqual(replay.youth!.intake.candidates)
    expect(applyYouthAction(game, { action: 'refresh_intake' }, first + 300).ok).toBe(false)
    intake.signed = Array.from({ length: YOUTH_INTAKE_KEEP }, (_, index) => `already-signed-${index}`)
    game.youthRefreshTickets = 1
    expect(applyYouthAction(game, { action: 'refresh_intake' }, first + 300).ok).toBe(false)
    expect(game.youthRefreshTickets).toBe(1)
    settleYouth(game, first + YOUTH_WEEK_MS)
    expect(game.youth!.intake.refreshCount).toBeUndefined()
  })

  it('uses elite guidance tickets before shop points, including with a zero balance', () => {
    const game = fixture()
    ensureYouth(game, now)
    game.shop!.points = 300
    game.youthEliteGuidanceTickets = 2
    const [first, second] = game.youth!.members
    expect(buyYouthGuidance(game, 'elite', first.player.id, now)).toMatchObject({ ok: true, usedTicket: true, price: 0, points: 300 })
    game.shop!.points = 0
    expect(buyYouthGuidance(game, 'advanced', second.player.id, now).ok).toBe(false)
    expect(buyYouthGuidance(game, 'elite', second.player.id, now)).toMatchObject({ ok: true, usedTicket: true, price: 0, points: 0 })
    expect(buyYouthGuidance(game, 'elite', second.player.id, now).ok).toBe(false)
    expect(second.guidance?.elite).toBe(true)
    expect(game.youthEliteGuidanceTickets).toBe(0)
    game.shop!.points = 200
    expect(applyYouthAction(game, { action: 'buy_guidance', guidanceId: 'elite', playerId: game.youth!.members[2].player.id, ticketOnly: true }, now).ok).toBe(false)
    expect(game.shop!.points).toBe(200)
  })

  it('checks injury boundaries, lineup and live locks, and preserves condition, energy and suspensions', () => {
    const game = fixture()
    const player = game.roster[0]
    const key = personKey(player)
    const boundary = now + 6 * game.season.gameDayMs
    game.minorInjuryHealTickets = 1
    game.injuries = { [key]: boundary + 1 }
    player.condition = 54
    player.energy = 23
    expect(healMinorInjury(game, player.id, now).ok).toBe(false)
    expect(healMinorInjury(game, 'unknown', now).ok).toBe(false)
    game.injuries[key] = boundary
    expect(healMinorInjury(game, player.id, now, true).ok).toBe(false)
    game.activeMatch = {} as ActiveMatchSave
    expect(healMinorInjury(game, player.id, now).ok).toBe(false)
    delete game.activeMatch
    game.suspensions = { [player.id]: { matches: 1, atRound: 1 } }
    expect(healMinorInjury(game, player.id, now).ok).toBe(false)
    expect(game.suspensions[player.id].matches).toBe(1)
    delete game.suspensions[player.id]
    const current = game.season.fixtures.find(fixture => fixture.isPlayer && fixture.round === game.season.round)!
    current.played = false
    const pregame = roundKickoffAt(game, current.round) - 1
    game.injuries[key] = pregame + 2000
    expect(healMinorInjury(game, player.id, pregame).ok).toBe(false)
    current.played = true
    game.injuries[key] = boundary
    expect(game.minorInjuryHealTickets).toBe(1)
    expect(healMinorInjury(game, player.id, now).ok).toBe(true)
    expect(game.injuries[key]).toBeUndefined()
    expect(game.minorInjuryHealTickets).toBe(0)
    expect(player).toMatchObject({ condition: 54, energy: 23 })
    expect(healMinorInjury(game, player.id, now).ok).toBe(false)
  })
})

describe('俱乐部公开外观', () => {
  const initialUi = { ...ui }
  const initialStatus = onlineState.status
  const initialMessages = chatState.messages
  afterEach(() => {
    setGame(originalGame)
    Object.assign(ui, initialUi)
    onlineState.status = initialStatus
    chatState.messages = initialMessages
    vi.unstubAllGlobals()
  })

  it('prices all six permanent kit templates and validates an equip request as a unit', () => {
    const game = fixture()
    game.shop!.points = 5200
    expect(Object.values(KIT_TEMPLATES).map(item => [item.name, item.price])).toEqual([
      ['复古翻领经典款', 400], ['剑条双拼主场款', 500], ['皇家金边礼服款', 700], ['暗夜极光战袍款', 900],
      ['百年庆典纪念款', 1200], ['殿堂大师典藏款', 1500],
    ])
    for (const id of Object.keys(KIT_TEMPLATES)) {
      expect(buyShopItem(game, id).ok).toBe(true)
      expect(buyShopItem(game, id).ok).toBe(false)
    }
    expect(game.shop!.points).toBe(0)
    expect(equipClubCosmetics(game, { equippedKitTemplate: 'kit_royal_gold', equippedTitle: 'feat_gk_saves_12' }).ok).toBe(false)
    expect(game.cosmetics?.equippedKitTemplate).toBeUndefined()
    expect(unlockClubTitle(game, 'feat_gk_saves_12')).toBe(true)
    expect(unlockKitPattern(game, 'feat_peak_80')).toBe(true)
    expect(unlockNameStyle(game, 'gold')).toBe(true)
    const cosmetics = { equippedKitTemplate: 'kit_royal_gold', equippedTitle: 'feat_gk_saves_12', equippedKitPattern: 'feat_peak_80', equippedNameStyle: 'gold' } as const
    expect(equipClubCosmetics(game, cosmetics).ok).toBe(true)
    expect(publicClubCosmetics(game.cosmetics)).toEqual(cosmetics)
    expect(equipClubCosmetics(game, { equippedKitTemplate: undefined, equippedTitle: null }).ok).toBe(true)
    expect(game.cosmetics?.equippedTitle).toBeUndefined()
    expect(game.cosmetics?.equippedKitTemplate).toBeUndefined()
    expect(game.cosmetics?.equippedNameStyle).toBe('gold')
    expect(game.cosmetics?.unlockedKitTemplates).toHaveLength(6)
  })

  it('renders titles, shimmer classes, composed jerseys and action buttons on the relevant screens', () => {
    const game = fixture()
    ensureYouth(game, Date.now())
    game.youthEliteGuidanceTickets = game.youthRefreshTickets = game.minorInjuryHealTickets = 1
    game.shop!.points = 400
    buyShopItem(game, 'kit_retro_collar')
    unlockClubTitle(game, 'feat_season_invincible')
    unlockKitPattern(game, 'feat_peak_80')
    unlockNameStyle(game, 'rainbow')
    equipClubCosmetics(game, {
      equippedTitle: 'feat_season_invincible', equippedKitPattern: 'feat_peak_80',
      equippedKitTemplate: 'kit_retro_collar', equippedNameStyle: 'rainbow',
    })
    const player = game.roster[0]
    game.injuries = { [personKey(player)]: Date.now() + game.season.gameDayMs }
    setGame(game)
    ui.clubTab = 'appearance'
    ui.kitStudioTab = 'template'
    const html = renderClub()
    expect(html).toContain('data-club-tab="appearance"')
    expect(html).toContain('data-cosmetic-slot="equippedTitle" data-cosmetic-id=""')
    expect(html).toContain('商店兑换 · 1,500 点')
    expect(html).toContain(KIT_TEMPLATES.kit_retro_collar.cut)
    expect(html).toContain(KIT_PATTERNS.feat_peak_80.path)
    expect(clubName('player')).toContain('title="不败神话"')
    expect(clubName('player')).toContain('data-tip="不败神话"')
    expect(clubName('player')).toContain('club-name club-name-rainbow')
    expect(styledClubName('player', game.clubName)).toContain('club-name-rainbow')
    expect(crest(clubLook('player'))).toContain('crest-kit')
    expect(clubRosterPanel({ id: 'other', name: '公开队名', color: '#254166', tier: 'division2', formationId: game.lineup.formationId,
      players: [], ...publicClubCosmetics(game.cosmetics) })).toContain('club-title-badge">不败神话')
    expect(renderShop()).toContain('免费使用特级指导券（余 1 张）')
    expect(renderShop()).toContain('永久拥有')
    expect(renderShop()).toContain('data-action="heal-minor-injury"')
    expect(renderYouth()).toContain('青训招募刷新券 1 张')
    expect(renderYouth()).toContain('data-action="youth-refresh_intake"')
    expect(renderYouth()).toContain('免费使用特级指导券（余 1 张）')
    expect(renderAcademy()).toContain('data-action="heal-minor-injury"')
    ui.detailPlayerId = player.id
    ui.playerDetailView = 'profile'
    expect(renderDetailOverlay()).toContain('data-action="heal-minor-injury"')
    onlineState.status = 'online'
    chatState.messages = [{
      id: 'appearance-share', accountId: 'other', username: 'coach', clubId: 'other', clubName: '公开队名',
      clubColor: '#254166', text: '俱乐部荣誉', at: now, share: buildChatSharedHonors(game),
      ...publicClubCosmetics(game.cosmetics),
    }]
    ui.chatOpen = true
    ui.chatPreviewMsgId = 'appearance-share'
    expect(renderChatDrawer()).toContain('club-title-badge">不败神话')
    expect(renderChatShareModal()).toContain('club-name-rainbow')
    expect(renderChatShareModal()).toContain('club-title-badge">不败神话')
  })

  it('paints the template and pattern together inside the 2D player marker', () => {
    vi.stubGlobal('Path2D', class {
      constructor(readonly path: string) {}
    })
    const ctx = { save: vi.fn(), restore: vi.fn(), clip: vi.fn(), translate: vi.fn(), scale: vi.fn(), fillRect: vi.fn(), fill: vi.fn() }
    paintKitMarker(ctx as unknown as CanvasRenderingContext2D,
      { equippedKitPattern: 'feat_peak_80', equippedKitTemplate: 'kit_royal_gold' }, 50, 40, 10)
    expect(ctx.clip).toHaveBeenCalledOnce()
    expect(ctx.translate).toHaveBeenCalledWith(40, 30)
    expect(ctx.fill).toHaveBeenNthCalledWith(1, { path: KIT_TEMPLATES.kit_royal_gold.cut })
    expect(ctx.fill).toHaveBeenNthCalledWith(2, { path: KIT_PATTERNS.feat_peak_80.path })
  })

  it('keeps authoritative inventory and the longest active injury while removing stale healed copies', () => {
    const game = fixture()
    game.youthEliteGuidanceTickets = 1
    game.youthRefreshTickets = 2
    game.minorInjuryHealTickets = 3
    game.shop!.seasonItemPurchases = { [game.season.index]: { youth_refresh_ticket: 4 } }
    unlockClubTitle(game, 'feat_season_invincible')
    game.injuries = { one: now + 10, two: now + 11, expired: now - 1 }
    const incoming = structuredClone(game)
    incoming.youthEliteGuidanceTickets = incoming.youthRefreshTickets = incoming.minorInjuryHealTickets = 100
    incoming.shop!.seasonItemPurchases = {}
    unlockNameStyle(incoming, 'rainbow')
    equipClubCosmetics(incoming, { equippedNameStyle: 'rainbow' })
    incoming.injuries = { one: now + 4, two: now + 12, healed: now + 100 }
    preserveRewardAuthority(game, incoming, now, { healed: now + 100 })
    expect(incoming).toMatchObject({ youthEliteGuidanceTickets: 1, youthRefreshTickets: 2, minorInjuryHealTickets: 3 })
    expect(incoming.shop).toEqual(game.shop)
    expect(incoming.cosmetics).toEqual(game.cosmetics)
    expect(incoming.injuries).toEqual({ one: now + 10, two: now + 12 })
  })
})
