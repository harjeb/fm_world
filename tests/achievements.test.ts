import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { requestApp } from './in-memory-app.ts'
import {
  ACHIEVEMENTS,
  PEAK_WELFARE_ACHIEVEMENT_ID,
  PEAK_WELFARE_MONEY,
  achievementCeilingBonus,
  achievementSummary,
  claimAchievement,
  claimAllAchievements,
  claimableAchievementCount,
  ensureAchievements,
  publicAchievementSummary,
  syncUnlockedAchievements,
} from '../src/game/achievements.ts'
import { startTraining } from '../src/game/actions.ts'
import { applyCupCeilingReward, clubCeilingBonus, cupCeilingBonus, effectiveClubCeilings } from '../src/game/cup-rewards.ts'
import { economyOf } from '../src/game/economy.ts'
import { ensureShop, shopPointsOf } from '../src/game/shop.ts'
import { CLUB_TITLES, equipClubCosmetics } from '../src/game/club-cosmetics.ts'
import { createInitialGame } from '../src/game/state.ts'
import { createWorldGame } from '../src/game/world.ts'
import { roundKickoffAt } from '../src/game/season.ts'
import { lineupRating } from '../src/game/club-rating.ts'
import { legendTeamById } from '../src/game/legend.ts'
import { buildPeakTeam } from '../src/game/peak.ts'
import { loadPveContent } from '../src/game/pve-content.ts'
import { APP_VERSION, CHANGELOG_RELEASES } from '../src/game/changelog.ts'
import { createAppServer, type AppServer } from '../server/app.ts'
import { agentView, applyAgentAction } from '../server/agent.ts'
import { readStoredAccounts, writeStoredAccounts } from './account-storage-helpers.ts'
import { renderAchievements } from '../src/ui/screens/achievements.ts'
import { renderHome } from '../src/ui/screens/home.ts'
import { renderChallenge } from '../src/ui/screens/challenge.ts'
import { renderSidebar } from '../src/ui/screens/shell.ts'
import { game as originalGame, setGame, ui } from '../src/ui/state.ts'
import { onlineState } from '../src/online.ts'
import type { MatchRecord } from '../src/game/types.ts'

beforeAll(loadPveContent)

const servers: AppServer[] = []
const dirs: string[] = []
const originalStatus = onlineState.status

function startServer(dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-ach-test-'))) {
  if (!dirs.includes(dir)) dirs.push(dir)
  const app = createAppServer({ dataDir: dir, staticDir: path.resolve('dist'), tickMs: 0 })
  servers.push(app)
  return { app, dir }
}

afterEach(() => {
  setGame(originalGame)
  onlineState.status = originalStatus
  for (const app of servers.splice(0)) app.close()
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('v1.0 成就系统与巅峰首胜 100 万福利', () => {
  it('当前版本与最新更新日志一致，并保留 v1.0.0 福利公告', () => {
    expect(CHANGELOG_RELEASES[0]?.version).toBe(APP_VERSION)
    expect(CHANGELOG_RELEASES.some((release) => release.version === 'v1.0.0')).toBe(true)
  })

  it('老存档已打过巅峰第 1 关自动幂等补发 100 万金币；新存档通关后可手动领取且不可重复领', () => {
    // 1. 模拟 1.0 上线前的老存档：无 achievements 字段，但已打通巅峰第 1 关
    const legacy = createInitialGame(1001)
    delete legacy.achievements
    legacy.pve!.peak.cleared = 3
    const beforeLegacyBal = economyOf(legacy).balance

    const firstSync = ensureAchievements(legacy, 10_000)
    expect(firstSync.changed).toBe(true)
    expect(firstSync.backfilledMoney).toBe(PEAK_WELFARE_MONEY)
    expect(economyOf(legacy).balance).toBe(beforeLegacyBal + PEAK_WELFARE_MONEY)
    const legacyAch = (legacy as { achievements?: { claimed: Record<string, { backfilled?: true }>; welfareBackfillMoney?: number } }).achievements
    expect(legacyAch?.claimed[PEAK_WELFARE_ACHIEVEMENT_ID]?.backfilled).toBe(true)
    expect(legacyAch?.welfareBackfillMoney).toBe(PEAK_WELFARE_MONEY)

    // 重复调用严格幂等，不重复发钱
    const secondSync = ensureAchievements(legacy, 20_000)
    expect(secondSync.changed).toBe(false)
    expect(secondSync.backfilledMoney).toBe(0)
    expect(economyOf(legacy).balance).toBe(beforeLegacyBal + PEAK_WELFARE_MONEY)

    // 已补发的福利不能再手领一次
    expect(claimAchievement(legacy, PEAK_WELFARE_ACHIEVEMENT_ID).ok).toBe(false)

    // 2. 新存档（1.0 新建）：初始未通关时不发钱；通关第 1 关后变为可领取，领取拿到 100 万
    const fresh = createInitialGame(1002)
    expect(fresh.achievements?.welfareBackfillChecked).toBe(true)
    expect(claimAchievement(fresh, PEAK_WELFARE_ACHIEVEMENT_ID).ok).toBe(false)

    fresh.pve!.peak.cleared = 1
    expect(claimableAchievementCount(fresh)).toBeGreaterThanOrEqual(1)
    const balBeforeClaim = economyOf(fresh).balance
    const claimed = claimAchievement(fresh, PEAK_WELFARE_ACHIEVEMENT_ID, 30_000)
    expect(claimed.ok).toBe(true)
    if (claimed.ok) {
      expect(claimed.money).toBe(PEAK_WELFARE_MONEY)
      expect(claimed.balance).toBe(balBeforeClaim + PEAK_WELFARE_MONEY)
    }
    expect(economyOf(fresh).balance).toBe(balBeforeClaim + PEAK_WELFARE_MONEY)
    expect(claimAchievement(fresh, PEAK_WELFARE_ACHIEVEMENT_ID).ok).toBe(false)
  })

  it('各项里程碑成就正确判定进度并在一键领取时发放商店点券与金币', () => {
    const game = createWorldGame(1003)

    // 触发多类别成就：巅峰 5 关、传奇 1 胜、球员卡 10 张（含 cardSeq）、设施 2 级、杯赛奖杯 1 座
    game.pve!.peak.cleared = 5
    game.pve!.legends['barcelona-2010-11'] = { played: 1, won: 1, drawn: 0, lost: 0, goals: 2, conceded: 1 }
    game.cardSeq = 10
    economyOf(game).academy = 6 // LV2
    game.pve!.trophies.push({
      cupId: 'season-community',
      cupName: '社区杯',
      seasonIndex: 1,
      wonAt: 1000,
      finalOpponent: '测试对手',
      finalScore: { home: 2, away: 0 },
    })
    ensureShop(game)
    const bal0 = economyOf(game).balance
    const pts0 = shopPointsOf(game)

    const summary = achievementSummary(game)
    expect(summary.total).toBe(ACHIEVEMENTS.length - 3)
    expect(summary.items.some(item => item.id.startsWith('prediction_'))).toBe(false)
    expect(summary.claimable).toBeGreaterThanOrEqual(7)
    expect(summary.pendingMoney).toBe(PEAK_WELFARE_MONEY)
    expect(summary.pendingShopPoints).toBe(20 + 30 + 20 + 20)
    expect(summary.pendingFans).toBe(1200)
    expect(summary.pendingRefreshTickets).toBe(1)

    const res = claimAllAchievements(game, 50_000)
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.money).toBe(PEAK_WELFARE_MONEY)
      expect(res.shopPoints).toBe(summary.pendingShopPoints)
    }
    expect(economyOf(game).balance).toBe(bal0 + PEAK_WELFARE_MONEY)
    expect(shopPointsOf(game)).toBe(pts0 + summary.pendingShopPoints)
    expect(claimableAchievementCount(game)).toBe(0)
    expect(claimAllAchievements(game).ok).toBe(false)

    // Agent API 同步支持
    game.pve!.peak.cleared = 10
    ensureShop(game)
    const ptsBeforeAgent = shopPointsOf(game)
    const view = agentView(game)
    expect(view.achievements.claimable).toBeGreaterThanOrEqual(1)
    const agentClaim = applyAgentAction(game, { action: 'claim_achievement', id: 'peak_clear_10' })
    expect(agentClaim.ok).toBe(true)
    expect(shopPointsOf(game)).toBe(ptsBeforeAgent + 30)
  })

  it('联机服务器自动为已过巅峰 1 关老账号补发 100 万，并权威校验 /api/achievements/claim 防篡改', async () => {
    const first = await startServer()
    const registered = await requestApp(first.app, '/api/register', { method: 'POST', body: { username: 'ach_alice', password: randomUUID().slice(0, 16) } })
    expect(registered.status).toBe(201)

    // 模拟重启前的老存档：无 achievements，但已通关巅峰第 5 关且有 1 张培养卡
    first.app.close()
    servers.pop()
    const stored = readStoredAccounts(first.dir)
    const alice = stored.accounts.find((acc: any) => acc.username === 'ach_alice')!
    const beforeBal = alice.game.economy!.balance
    alice.game.pve!.peak.cleared = 5
    alice.game.pve!.peak.stageRewardVersion = 2
    alice.game.pve!.peak.claimedStageRewards = [1, 2, 3, 4, 5]
    alice.game.cardSeq = 1
    delete alice.game.achievements
    writeStoredAccounts(first.dir, stored)

    const restarted = await startServer(first.dir)
    const token = registered.body.token
    const { status, body: loaded } = await requestApp(restarted.app, '/api/game', { token })
    expect(status).toBe(200)

    // 已自动补发 100 万金币（且未动巅峰商店点数之外的成就点券）
    expect(loaded.game.economy.balance).toBe(beforeBal + PEAK_WELFARE_MONEY)
    expect(loaded.game.achievements.claimed[PEAK_WELFARE_ACHIEVEMENT_ID]?.backfilled).toBe(true)
    const pointsBefore = loaded.game.shop.points

    // 伪造清空 achievements.claimed 试图重领 → 服务器 PUT /api/game 忽略客户端 achievements
    const forged = structuredClone(loaded.game)
    forged.achievements = { version: 1, claimed: {}, welfareBackfillChecked: true }
    const putRes = await requestApp(restarted.app, '/api/game', {
      method: 'PUT', token, body: { game: forged, baseRevision: loaded.revision },
    })
    expect(putRes.status).toBe(200)

    const { status: claimStatus, body: claimed } = await requestApp(restarted.app, '/api/achievements/claim', {
      method: 'POST', token, body: { all: true },
    })
    expect(claimStatus).toBe(200)
    expect(claimed.ok).toBe(true)
    expect(claimed.money).toBe(0)
    expect(claimed.shopPoints).toBe(40)
    expect(claimed.game.shop.points).toBe(pointsBefore + claimed.shopPoints)
    expect(claimed.game.economy.balance).toBe(beforeBal + PEAK_WELFARE_MONEY)
  })
})

describe('v1.0 UI：成就页、总览联赛/杯赛分色、友谊赛五星实力与挑战 RANK', () => {
  it('成就页与侧栏徽章正常渲染，展示 1.0 福利自动补发提示与领取按钮', () => {
    const game = createWorldGame(1004)
    delete game.achievements
    game.pve!.peak.cleared = 5
    ensureAchievements(game)
    setGame(game)

    const sidebar = renderSidebar()
    expect(sidebar).toContain('data-nav="achievements"')
    const html = renderAchievements()
    expect(html).toContain('1.0 正式版巅峰首胜福利已自动补发')
    expect(html).toContain('已自动补发')
    expect(html).toContain('一键领取全部')
    expect(html).toContain('商店点券 +20')
  })

  it('总览页对「联赛」与「杯赛」采用不同颜色标签区分，且展示待领成就提示条', () => {
    const game = createWorldGame(1005, undefined, undefined, Date.UTC(2026, 10, 9, 12))
    game.cardSeq = 1
    game.matchHistory = [
      { id: 'm-league', isLeague: true, round: 1, score: { home: 2, away: 1 }, result: 'win', homeId: 'player', awayId: 'a1', homeName: '我队', awayName: '对手A' } as MatchRecord,
      { id: 'm-cup', isLeague: false, mode: 'cup', cupId: 'season-community', score: { home: 1, away: 0 }, result: 'win', homeId: 'player', awayId: 'a2', homeName: '我队', awayName: '对手B' } as MatchRecord,
    ]
    setGame(game)
    onlineState.status = 'offline'

    // 下一场是联赛：蓝色 info 标签；最近比赛里联赛用 info、杯赛用 gold
    const leagueHome = renderHome()
    expect(leagueHome).toContain('<span class="tag info">联赛</span>')
    expect(leagueHome).toContain('<span class="tag info">联赛 · 第 1 轮</span>')
    expect(leagueHome).toContain('<span class="tag info">联赛第 1 轮</span>')
    expect(leagueHome).toContain('<span class="tag gold">社区杯</span>')
    expect(leagueHome).toContain('有 1 项俱乐部成就已完成待领取')

    // 下一场是正式杯赛：金色 gold 标签
    game.shared = true
    const own = game.world!.clubs.find((c) => c.id === 'player')!.squadKey!
    const cupAt = roundKickoffAt(game, 1) - 2 * 3600_000
    game.world!.seasonCupMode = 1
    game.world!.seasonCups = {
      version: 1,
      seasonIndex: 1,
      qualificationRound: 6,
      createdAt: cupAt - 86_400_000,
      delayedLeagueRounds: [],
      cups: [{
        id: 'community',
        name: '社区杯',
        entrants: [own, 'd2s_01'],
        dates: [cupAt],
        rounds: [{ round: 1, kickoffAt: cupAt, byes: [], fixtures: [{ id: 'c1', cupId: 'community', round: 1, homeId: own, awayId: 'd2s_01', kickoffAt: cupAt, played: false }] }],
      }],
    }
    onlineState.status = 'online'
    const cupHome = renderHome()
    expect(cupHome).toContain('<span class="tag gold">社区杯</span>')
    expect(cupHome).toContain('<span class="tag gold">社区杯 · 决赛</span>')
  })

  it('挑战页：友谊赛实力用星星表示，且友谊赛/传奇/巅峰全部改用联赛同款 RANK 值', () => {
    const game = createWorldGame(1006)
    setGame(game)
    onlineState.status = 'offline'

    // 1. 友谊赛
    ui.challengeMode = 'friendly'
    const friendly = renderChallenge()
    expect(friendly).toContain('class="star-rating"')
    expect(friendly).not.toContain(' / 5</td>')
    expect(friendly).toContain('>RANK</th>')
    expect(friendly).not.toContain('>平均 CA</th>')
    const sampleTeam = game.aiTeams[0]
    expect(friendly).toContain(String(Math.round(lineupRating(sampleTeam.players, sampleTeam.lineup))))

    // 2. 传奇挑战
    ui.challengeMode = 'legend'
    ui.legendTier = 'S+'
    ui.legendSearch = ''
    ui.legendCountry = 'ALL'
    ui.legendEra = 'ALL'
    const legend = renderChallenge()
    expect(legend).toContain('>RANK</th>')
    expect(legend).not.toContain('>首发 CA</th>')
    const barca = legendTeamById('barcelona-2010-11')!
    expect(legend).toContain(String(Math.round(lineupRating(barca.players, barca.lineup))))

    // 3. 巅峰之路
    ui.challengeMode = 'peak'
    ui.peakPreviewStage = 1
    const peak = renderChallenge()
    expect(peak).toContain('对手 RANK')
    expect(peak).not.toContain('首发平均 CA')
    expect(peak).not.toContain('目标 CA')
    const stage1 = buildPeakTeam(1)
    expect(peak).toContain(String(Math.round(lineupRating(stage1.players, stage1.lineup))))
  })
})

describe('高难隐藏成就', () => {
  it('包含原有和新增常规成就、隐藏挑战，未解锁时 UI 与对外视图均以 ？？？ 脱敏展示', () => {
    const standard = ACHIEVEMENTS.filter((a) => !a.hidden)
    const hidden = ACHIEVEMENTS.filter((a) => a.hidden)
    expect(standard).toHaveLength(51)
    expect(hidden).toHaveLength(54)
    expect(ACHIEVEMENTS).toHaveLength(105)

    const game = createWorldGame(1007)
    const pub = publicAchievementSummary(game)
    expect(pub.hiddenTotal).toBe(54)
    expect(pub.hiddenUnlocked).toBe(0)
    const tenGoalPub = pub.items.find((i) => i.id === 'feat_team_10_goals')!
    expect(tenGoalPub.title).toBe('？？？')
    expect(tenGoalPub.unlocked).toBe(false)
    expect(tenGoalPub.claimable).toBe(false)
    expect(tenGoalPub.hasReward).toBe(true)
    // 不败赛季不会在开季 0 场时误判解锁
    expect(pub.items.find((i) => i.id === 'feat_season_invincible')!.unlocked).toBe(false)

    setGame(game)
    ui.achievementFilter = 'hidden'
    const html = renderAchievements()
    expect(html).toContain('？？？')
    expect(html).toContain('球衣花纹')
    expect(html).not.toContain('十全十美')
    expect(html).not.toContain('十二码心脏')
    ui.achievementFilter = 'all'
  })

  it('单场 10 球、帽子戏法、大四喜、点球胜、门神、超级替补、红牌逆袭与赛季/豪门高难成就均可准确解锁且永久留档', () => {
    const game = createWorldGame(1008)
    const emptyTeamStats = {
      possession: 72, passes: 260, passesCompleted: 240, shots: 28, shotsOnTarget: 16,
      goals: 10, interceptions: 12, tackles: 14, fouls: 6, corners: 9, xg: 6.4, distance: 110,
      yellowCards: 1, redCards: 1,
    }
    const oppStats = {
      possession: 28, passes: 140, passesCompleted: 100, shots: 3, shotsOnTarget: 0,
      goals: 0, interceptions: 5, tackles: 8, fouls: 12, corners: 1, xg: 0.2, distance: 102,
      yellowCards: 2, redCards: 0,
    }
    game.matchHistory.unshift({
      id: 'epic-10-0',
      seed: 1,
      createdAt: 1000,
      isLeague: true,
      round: 1,
      homeId: 'player',
      awayId: 'opp-1',
      homeName: '我队',
      awayName: '弱旅',
      score: { home: 10, away: 0 },
      result: 'win',
      stats: { home: emptyTeamStats, away: oppStats },
      playerStats: [
        { playerId: 'p1', name: '神锋', side: 'home', minutes: 90, onMinute: 0, passes: 30, passesCompleted: 28, shots: 10, shotsOnTarget: 8, goals: 6, assists: 3, tackles: 1, interceptions: 1, distance: 10, staminaLeft: 50, touches: 60, rating: 10.0 },
        { playerId: 'p2', name: '奇兵', side: 'home', minutes: 30, onMinute: 60, passes: 15, passesCompleted: 14, shots: 4, shotsOnTarget: 3, goals: 2, assists: 0, tackles: 0, interceptions: 0, distance: 4, staminaLeft: 80, touches: 22, rating: 8.5 },
        { playerId: 'p3', name: '中核', side: 'home', minutes: 90, onMinute: 0, passes: 80, passesCompleted: 76, shots: 2, shotsOnTarget: 1, goals: 1, assists: 4, tackles: 9, interceptions: 9, distance: 12, staminaLeft: 45, touches: 95, rating: 9.6 },
        { playerId: 'p4', name: '边锋', side: 'home', minutes: 90, onMinute: 0, passes: 35, passesCompleted: 30, shots: 2, shotsOnTarget: 1, goals: 1, assists: 0, tackles: 1, interceptions: 1, distance: 11, staminaLeft: 55, touches: 44, rating: 7.8 },
        { playerId: 'p5', name: '门神', side: 'home', minutes: 90, onMinute: 0, passes: 20, passesCompleted: 19, shots: 0, shotsOnTarget: 0, goals: 0, assists: 0, saves: 12, tackles: 0, interceptions: 1, distance: 5, staminaLeft: 90, touches: 30, rating: 9.0 },
      ],
    } as MatchRecord)

    // 点球大战胜利 + 少射 10 脚防反胜
    game.challengeHistory.unshift({
      id: 'epic-pen',
      seed: 2,
      createdAt: 2000,
      isLeague: false,
      mode: 'cup',
      homeId: 'player',
      awayId: 'opp-2',
      homeName: '我队',
      awayName: '强敌',
      score: { home: 1, away: 1 },
      shootout: { home: 5, away: 4 },
      result: 'win',
      stats: {
        home: { ...emptyTeamStats, shots: 4, possession: 35, redCards: 0 },
        away: { ...oppStats, shots: 18, shotsOnTarget: 6, goals: 1 },
      },
      playerStats: [],
    } as unknown as MatchRecord)

    // 豪门与赛季成就：5 连胜、S+ 传奇首胜、全部 7 座设施 5 级、5 本彩书、董事会 S 级
    const playerFixtures = game.season.fixtures.filter((f) => f.isPlayer).slice(0, 5)
    for (const f of playerFixtures) {
      f.played = true
      f.score = f.homeId === 'player' ? { home: 2, away: 0 } : { home: 0, away: 2 }
    }
    game.pve!.legends['barcelona-2010-11'] = { played: 1, won: 1, drawn: 0, lost: 0, goals: 2, conceded: 1 }
    const eco = economyOf(game)
    eco.stadium = eco.academy = eco.medical = eco.shop = eco.sponsor = eco.psychology = eco.tactics = eco.analytics = eco.weather = 25
    game.legendBooks = [
      { id: 'lg_tiki_taka', tier: 'rainbow' },
      { id: 'lg_counter', tier: 'rainbow' },
      { id: 'lg_high_press', tier: 'rainbow' },
      { id: 'lg_long_shot', tier: 'rainbow' },
      { id: 'lg_finisher', tier: 'rainbow' },
    ] as any
    game.board = { version: 1, confidence: 90, lastGrade: 'S', history: [] }

    expect(syncUnlockedAchievements(game, 99_000)).toBe(true)
    const summary = achievementSummary(game)
    const byId = new Map(summary.items.map((i) => [i.id, i]))

    const mustBeUnlocked = [
      'feat_hat_trick', 'feat_poker', 'feat_six_goals_player',
      'feat_team_5_goals', 'feat_team_8_goals', 'feat_team_10_goals',
      'feat_margin_5', 'feat_margin_8', 'feat_assist_3', 'feat_assist_4', 'feat_goal_assist_double',
      'feat_shootout_win', 'feat_rating_95', 'feat_rating_10',
      'feat_gk_saves_8', 'feat_gk_saves_12', 'feat_gk_clean_saves_6',
      'feat_sub_hero', 'feat_tackle_8', 'feat_intercept_8',
      'feat_possession_70', 'feat_shots_25_win', 'feat_underdog_shot_win',
      'feat_red_card_win', 'feat_clean_sheet_zero_shots', 'feat_goal_fest_draw', 'feat_pass_accuracy_90',
      'feat_league_clean_streak_5',
      'feat_legend_splus_win', 'feat_all_facilities_max', 'feat_rainbow_books_5', 'feat_board_grade_s',
    ]
    for (const id of mustBeUnlocked) {
      expect(byId.get(id)?.unlocked, id).toBe(true)
      expect(byId.get(id)?.claimed, id).toBe(false)
      expect(byId.get(id)?.claimable, id).toBe(true)
    }
    expect(claimAchievement(game, 'feat_poker', 99_000)).toMatchObject({ ok: true, kitPatterns: ['kp_quarters'] })
    // 联赛 5 连胜与单场五子登科已配置主属性上限 +50 奖励，达成后可直接领取
    expect(byId.get('feat_league_streak_5')?.unlocked).toBe(true)
    expect(byId.get('feat_league_streak_5')?.claimable).toBe(true)
    expect(byId.get('feat_league_streak_5')?.reward.ceilingBonus).toBe(50)
    expect(byId.get('feat_five_goals_player')?.unlocked).toBe(true)
    expect(byId.get('feat_five_goals_player')?.claimable).toBe(true)
    expect(byId.get('feat_five_goals_player')?.reward.ceilingBonus).toBe(50)

    // 达成后仍能刷新纪录，且不会重置解锁时间。
    const hatTrick = byId.get('feat_hat_trick')!
    expect(hatTrick.current).toBe(6)
    expect(hatTrick.target).toBe(3)
    game.matchHistory[0].playerStats[0].goals = 8
    expect(syncUnlockedAchievements(game, 110_000)).toBe(true)
    expect(game.achievements?.unlocked?.feat_hat_trick).toBe(99_000)
    expect(game.achievements?.bestProgress?.feat_hat_trick).toBe(8)
    expect(syncUnlockedAchievements(game, 120_000)).toBe(false)

    // 即使清空历史战报，仍保留揭晓状态和最高纪录。
    game.matchHistory = []
    game.challengeHistory = []
    const pubAfterPrune = publicAchievementSummary(game)
    expect(pubAfterPrune.items.find((i) => i.id === 'feat_team_10_goals')?.title).toBe('十全十美')
    expect(pubAfterPrune.items.find((i) => i.id === 'feat_shootout_win')?.title).toBe('十二码心脏')
    expect(pubAfterPrune.items.find((i) => i.id === 'feat_hat_trick')?.current).toBe(8)

    setGame(game)
    const rendered = renderAchievements()
    expect(rendered).toContain('十全十美')
    expect(rendered).toContain('大四喜')
    expect(rendered).toContain('十二码心脏')
    expect(rendered).toContain('隐藏已揭晓')
    const hatTrickCard = rendered.split('data-achievement-card="feat_hat_trick"')[1].split('</article>')[0]
    expect(hatTrickCard).toContain('最高纪录 8 球')
    expect(hatTrickCard).toContain('data-action="chat-share-achievement" data-achievement="feat_hat_trick"')
    const lockedCard = rendered.split('data-achievement-card="feat_peak_80"')[1].split('</article>')[0]
    expect(lockedCard).not.toContain('chat-share-achievement')
    expect(lockedCard).not.toContain('最高纪录')

    // 旧档只有解锁记录，不能把门槛误报为确切纪录。
    delete game.achievements!.bestProgress
    const legacyCard = renderAchievements().split('data-achievement-card="feat_hat_trick"')[1].split('</article>')[0]
    expect(legacyCard).toContain('最高纪录 ≥ 3 球')
  })

  it('联赛 5 连胜 (+50) 与 10 连胜 (+100) 主属性上限独立叠加，并与奖杯上限叠加且实时同步培养', () => {
    const game = createWorldGame(1009)
    const player = game.roster.find((item) => item.positions.GK === 0)!
    const basePassingCeiling = player.ceilings.passing

    // 培养开始前无上限加成
    expect(achievementCeilingBonus(game)).toBe(0)
    expect(clubCeilingBonus(game)).toBe(0)
    expect(startTraining(game, player.id, 17).ok).toBe(true)
    expect(game.training[player.id].cupCeilingBonus).toBe(0)

    // 豪取联赛 5 连胜 → 解锁并可领取 +50
    const fixtures = game.season.fixtures.filter((f) => f.isPlayer)
    for (const f of fixtures.slice(0, 5)) {
      f.played = true
      f.score = f.homeId === 'player' ? { home: 2, away: 0 } : { home: 0, away: 2 }
    }
    const beforeClaim5 = achievementSummary(game)
    expect(beforeClaim5.pendingCeilingBonus).toBe(50)
    expect(beforeClaim5.earnedCeilingBonus).toBe(0)
    expect(beforeClaim5.maxCeilingBonus).toBe(250)

    const claim5 = claimAchievement(game, 'feat_league_streak_5', 50_000)
    expect(claim5.ok).toBe(true)
    if (claim5.ok) {
      expect(claim5.ceilingBonus).toBe(50)
      expect(claim5.totalCeilingBonus).toBe(50)
    }
    expect(achievementCeilingBonus(game)).toBe(50)
    expect(clubCeilingBonus(game)).toBe(50)
    // 进行中的培养实时吃到 +50
    expect(game.training[player.id].cupCeilingBonus).toBe(50)
    expect(effectiveClubCeilings(player, clubCeilingBonus(game)).passing).toBe(Math.min(2000, basePassingCeiling + 50))

    // 继续连胜至 10 连胜 → 领取 +100，独立叠加到 +150（不是取最大值 100）
    for (const f of fixtures.slice(5, 10)) {
      f.played = true
      f.score = f.homeId === 'player' ? { home: 3, away: 1 } : { home: 1, away: 3 }
    }
    const claim10 = claimAchievement(game, 'feat_league_streak_10', 60_000)
    expect(claim10.ok).toBe(true)
    if (claim10.ok) {
      expect(claim10.ceilingBonus).toBe(100)
      expect(claim10.totalCeilingBonus).toBe(150)
    }
    expect(achievementCeilingBonus(game)).toBe(150)
    expect(clubCeilingBonus(game)).toBe(150)
    expect(game.training[player.id].cupCeilingBonus).toBe(150)

    // 再拿星联杯 (+250) → 奖杯与成就上限独立叠加到 +400，奖杯函数本身仍保持纯奖杯口径 250
    expect(applyCupCeilingReward(game, 'cross')).toBe(250)
    expect(cupCeilingBonus(game)).toBe(250)
    expect(achievementCeilingBonus(game)).toBe(150)
    expect(clubCeilingBonus(game)).toBe(400)
    expect(game.training[player.id].cupCeilingBonus).toBe(400)
    expect(effectiveClubCeilings(player, clubCeilingBonus(game)).passing).toBe(Math.min(2000, basePassingCeiling + 400))

    // Agent 视图与成就页面均展示上限奖励
    const view = agentView(game)
    expect(view.honors.cupCeilingBonus).toBe(250)
    expect(view.honors.achievementCeilingBonus).toBe(150)
    expect(view.honors.clubCeilingBonus).toBe(400)
    setGame(game)
    const html = renderAchievements()
    expect(html).toContain('主属性上限 +50')
    expect(html).toContain('主属性上限 +100')
    expect(html).toContain('+150')
  })

  it('单季五十球神迹（联赛+杯赛合计，不含友谊/巅峰）与五子登科各奖 +50 上限，全部成就+星联杯总计 +500', () => {
    const game = createWorldGame(1010)
    const striker = game.roster.find((item) => item.positions.GK === 0)!
    const own = game.world!.clubs.find((c) => c.id === 'player')!.squadKey!
    const mkStat = (playerId: string, goals: number) => ({
      playerId: `home:${playerId}`,
      sourceId: playerId,
      name: striker.name,
      side: 'home' as const,
      minutes: 90,
      passes: 20,
      passesCompleted: 18,
      shots: goals + 2,
      goals,
      assists: 0,
      tackles: 0,
      interceptions: 0,
      distance: 10,
      staminaLeft: 60,
      touches: 30,
    })

    // 友谊赛 40 球不计入单季五十球；第 2 赛季 20 球不与第 1 赛季合并
    game.challengeHistory.push(
      { id: 'fr-1', isLeague: false, mode: 'friendly', seasonIndex: 1, homeId: 'player', awayId: 'a1', score: { home: 40, away: 0 }, result: 'win', playerStats: [mkStat(striker.id, 40)] } as MatchRecord,
      { id: 'cup-s2', isLeague: false, mode: 'cup', seasonIndex: 2, homeId: 'player', awayId: 'a2', score: { home: 20, away: 0 }, result: 'win', playerStats: [mkStat(striker.id, 20)] } as MatchRecord,
    )
    // 第 1 赛季：联赛战报 30 球（第 1 轮，同步写入赛程 scorers 验证不重复计入）+ 赛程回退 8 球（第 2 轮无战报）+ 杯赛战报 7 球 + 赛季杯赛赛程 5 球 = 50 球
    game.matchHistory.push(
      { id: 'lg-r1', isLeague: true, round: 1, seasonIndex: 1, homeId: 'player', awayId: 'a1', score: { home: 30, away: 0 }, result: 'win', playerStats: [mkStat(striker.id, 30)] } as MatchRecord,
    )
    game.challengeHistory.push(
      { id: 'cup-m1', isLeague: false, mode: 'cup', cupFixtureId: 'cf-1', seasonIndex: 1, homeId: 'player', awayId: 'a2', score: { home: 7, away: 0 }, result: 'win', playerStats: [mkStat(striker.id, 7)] } as MatchRecord,
    )
    const pFixtures = game.season.fixtures.filter((f) => f.isPlayer)
    pFixtures[0].played = true
    pFixtures[0].round = 1
    pFixtures[0].scorers = [{ playerId: striker.id, name: striker.name, goals: 30, teamId: 'player' }]
    pFixtures[1].played = true
    pFixtures[1].round = 2
    pFixtures[1].scorers = [{ playerId: striker.id, name: striker.name, goals: 8, teamId: 'player' }]
    game.world!.seasonCups = {
      version: 1,
      seasonIndex: 1,
      qualificationRound: 6,
      createdAt: 1000,
      delayedLeagueRounds: [],
      cups: [{
        id: 'community',
        name: '社区杯',
        entrants: [own, 'd2s_01'],
        dates: [2000],
        rounds: [{
          round: 1,
          kickoffAt: 2000,
          byes: [],
          fixtures: [
            // cf-1 已在 challengeHistory 计入 7 球，不能重复计
            { id: 'cf-1', cupId: 'community', round: 1, homeId: own, awayId: 'd2s_01', kickoffAt: 2000, played: true, matchId: 'cup-m1', scorers: [{ playerId: striker.id, name: striker.name, goals: 7, teamId: own }] },
            // cf-2 仅在赛季杯赛程中存在，补计 5 球
            { id: 'cf-2', cupId: 'community', round: 1, homeId: own, awayId: 'd2s_01', kickoffAt: 2000, played: true, scorers: [{ playerId: striker.id, name: striker.name, goals: 5, teamId: own }] },
          ],
        }],
      }],
    }

    // 同时凑齐联赛 10 连胜
    for (const f of pFixtures.slice(0, 10)) {
      f.played = true
      f.score = f.homeId === 'player' ? { home: 2, away: 0 } : { home: 0, away: 2 }
    }

    const summary = achievementSummary(game)
    const byId = new Map(summary.items.map((i) => [i.id, i]))
    expect(byId.get('feat_season_player_50_goals')?.current).toBe(50)
    expect(byId.get('feat_season_player_50_goals')?.unlocked).toBe(true)
    expect(byId.get('feat_season_player_50_goals')?.claimable).toBe(true)
    expect(byId.get('feat_five_goals_player')?.unlocked).toBe(true)
    expect(byId.get('feat_five_goals_player')?.claimable).toBe(true)

    const claimed = claimAllAchievements(game, 90_000)
    expect(claimed.ok).toBe(true)
    expect(achievementCeilingBonus(game)).toBe(250)
    expect(applyCupCeilingReward(game, 'cross')).toBe(250)
    expect(clubCeilingBonus(game)).toBe(500)
  })

  it('联赛单赛季 38 轮全胜解锁隐藏成就「无敌是多么寂寞」并奖励同名头衔', () => {
    const game = createInitialGame(1099)
    const ownRow = game.season.table.find((row) => row.teamId === 'player')!

    // 37 胜 1 平 0 负完赛：仅解锁不败金身，不解锁全胜成就
    game.season.finished = true
    ownRow.played = 38
    ownRow.won = 37
    ownRow.drawn = 1
    ownRow.lost = 0
    ownRow.points = 112
    const drawSummary = achievementSummary(game)
    expect(drawSummary.items.find((i) => i.id === 'feat_season_invincible')?.unlocked).toBe(true)
    expect(drawSummary.items.find((i) => i.id === 'feat_season_perfect')?.unlocked).toBe(false)

    // 38 胜 0 平 0 负但赛季尚未完赛：不解锁
    game.season.finished = false
    ownRow.won = 38
    ownRow.drawn = 0
    ownRow.points = 114
    expect(achievementSummary(game).items.find((i) => i.id === 'feat_season_perfect')?.unlocked).toBe(false)

    // 38 轮完赛全胜：解锁并可领取「无敌是多么寂寞」头衔且可佩戴
    game.season.finished = true
    const summary = achievementSummary(game)
    const perfect = summary.items.find((i) => i.id === 'feat_season_perfect')!
    expect(perfect.unlocked).toBe(true)
    expect(perfect.claimable).toBe(true)
    expect(perfect.title).toBe('无敌是多么寂寞')
    expect(CLUB_TITLES.feat_season_perfect?.name).toBe('无敌是多么寂寞')

    const claimed = claimAchievement(game, 'feat_season_perfect', 50_000)
    expect(claimed.ok).toBe(true)
    if (claimed.ok) expect(claimed.clubTitles).toEqual(['feat_season_perfect'])
    expect(game.cosmetics?.unlockedTitles).toContain('feat_season_perfect')
    expect(equipClubCosmetics(game, { equippedTitle: 'feat_season_perfect' })).toEqual({ ok: true })
    expect(game.cosmetics?.equippedTitle).toBe('feat_season_perfect')
  })
})
