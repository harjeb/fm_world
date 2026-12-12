import { afterEach, describe, expect, it } from 'vitest'
import { buildChatSharedMatch, isValidChatMessage, type ChatMessage } from '../src/game/chat.ts'
import { formatPlayerBriefStats, resolvePlayerMatchRating } from '../src/game/match/performance.ts'
import { createMatchRecord, teamInputFromAI, teamInputFromLineup } from '../src/game/match/setup.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import { emptyTeamStats } from '../src/game/pes/settle.ts'
import { buildMatchPlayerSummaries } from '../src/game/review.ts'
import { createInitialGame } from '../src/game/state.ts'
import type { MatchRecord, PlayerMatchStats } from '../src/game/types.ts'
import { chatState } from '../src/online.ts'
import { renderChatShareModal } from '../src/ui/screens/chat.ts'
import { renderReview } from '../src/ui/screens/review.ts'
import { game, setGame, ui } from '../src/ui/state.ts'

const originalGame = game
const originalMessages = chatState.messages

function makeStat(overrides: Partial<PlayerMatchStats> = {}): PlayerMatchStats {
  return {
    playerId: 'home:p1',
    sourceId: 'p1',
    name: '林锋',
    side: 'home',
    position: 'CF',
    number: 9,
    minutes: 90,
    onMinute: 0,
    offMinute: 90,
    passes: 24,
    passesCompleted: 20,
    shots: 4,
    shotsOnTarget: 3,
    xg: 0.92,
    chancesCreated: 1,
    chancesConverted: 1,
    xa: 0.25,
    tackleAttempts: 2,
    saves: 0,
    goalsConceded: 0,
    xgConceded: 0,
    claims: 0,
    goals: 2,
    assists: 1,
    tackles: 1,
    interceptions: 0,
    distance: 940,
    staminaLeft: 62,
    touches: 36,
    yellowCards: 0,
    redCards: 0,
    ...overrides,
  }
}

function makeRecord(playerStats: PlayerMatchStats[], overrides: Partial<MatchRecord> = {}): MatchRecord {
  return {
    id: 'm-rating-test',
    seed: 77,
    createdAt: 1000,
    seasonIndex: 4,
    isLeague: true,
    round: 3,
    homeId: 'player',
    awayId: 'opp-1',
    homeName: '我方俱乐部',
    awayName: '客场强敌',
    opponentId: 'opp-1',
    score: { home: 2, away: 0 },
    result: 'win',
    stats: {
      home: { ...emptyTeamStats(), possession: 56, shots: 12, shotsOnTarget: 6, goals: 2, xg: 1.84, passes: 180, passesCompleted: 148 },
      away: { ...emptyTeamStats(), possession: 44, shots: 7, shotsOnTarget: 3, goals: 0, xg: 0.62, passes: 140, passesCompleted: 108 },
    },
    lineup: originalGame.lineup,
    playerStats,
    skillStats: [],
    failureStats: [],
    keyEvents: [],
    instructions: [],
    ...overrides,
  }
}

afterEach(() => {
  setGame(originalGame)
  ui.reviewId = null
  ui.reviewAutoOpen = false
  ui.chatPreviewMsgId = null
  chatState.messages = originalMessages
})

describe('赛后总结：球员评分与简要数据', () => {
  it('能按位置生成可读的简要数据，并支持存储评分与回退计算', () => {
    const striker = makeStat({ rating: undefined })
    expect(resolvePlayerMatchRating(striker)).toBe(8.8)
    expect(formatPlayerBriefStats(striker, { includeCards: false })).toBe('2球 · 1助 · 射4(正3) · 造机会1 · 传20/24')

    // 无 context 回退计算时应识别 stats.position（后卫与前锋不再统一误按 CM 评分）
    const defender = makeStat({
      playerId: 'home:cb1',
      name: '铁血中卫',
      position: 'CB',
      goals: 0,
      assists: 0,
      shots: 0,
      shotsOnTarget: 0,
      chancesCreated: 0,
      passes: 16,
      passesCompleted: 14,
      tackles: 4,
      tackleAttempts: 12,
      interceptions: 8,
      rating: undefined,
    })
    expect(resolvePlayerMatchRating(defender)).toBeGreaterThanOrEqual(7.8)

    const keeper = makeStat({
      playerId: 'home:gk1',
      name: '顾门神',
      position: 'GK',
      number: 1,
      goals: 0,
      assists: 0,
      shots: 0,
      shotsOnTarget: 0,
      chancesCreated: 0,
      saves: 5,
      goalsConceded: 0,
      claims: 2,
      passes: 20,
      passesCompleted: 16,
      tackles: 0,
      interceptions: 0,
      rating: 7.4,
    })
    expect(resolvePlayerMatchRating(keeper)).toBe(7.4)
    expect(formatPlayerBriefStats(keeper)).toBe('5扑救 · 零封 · 2摘球 · 传16/20')

    const concededKeeper = makeStat({
      playerId: 'away:gk2',
      side: 'away',
      name: '对手门将',
      position: 'GK',
      number: 1,
      goals: 0,
      assists: 0,
      shots: 0,
      shotsOnTarget: 0,
      chancesCreated: 0,
      saves: 3,
      goalsConceded: 2,
      claims: 0,
      passes: 18,
      passesCompleted: 13,
      tackles: 0,
      interceptions: 0,
    })
    expect(formatPlayerBriefStats(concededKeeper)).toBe('3扑救 · 失2球 · 传13/18')

    const quietSub = makeStat({
      playerId: 'home:sub1',
      name: '小替补',
      position: 'CMF',
      minutes: 11,
      onMinute: 79,
      goals: 0,
      assists: 0,
      shots: 0,
      shotsOnTarget: 0,
      chancesCreated: 0,
      passes: 0,
      passesCompleted: 0,
      tackles: 0,
      interceptions: 0,
      touches: 6,
      yellowCards: 1,
    })
    expect(formatPlayerBriefStats(quietSub, { includeCards: false })).toBe('触球6')
    expect(formatPlayerBriefStats(quietSub, { includeCards: true })).toBe('黄牌')

    const legacy: PlayerMatchStats = {
      playerId: 'home:old',
      name: '旧战报球员',
      side: 'home',
      minutes: 90,
      passes: 30,
      passesCompleted: 25,
      shots: 2,
      goals: 1,
      tackles: 2,
      interceptions: 1,
      distance: 880,
      staminaLeft: 55,
      touches: 34,
    }
    expect(resolvePlayerMatchRating(legacy)).toBeUndefined()
    expect(formatPlayerBriefStats(legacy)).toBe('1球 · 射2 · 传25/30 · 抢断2 · 拦截1')
  })

  it('复盘页渲染球员评分与简要数据总览（含 MVP、主客队均分与升级后的详细数据表）', () => {
    const mvp = makeStat({ name: '林锋', side: 'home', position: 'CF', number: 9, rating: 8.6 })
    const keeper = makeStat({
      playerId: 'home:gk1',
      sourceId: 'gk1',
      name: '顾门神',
      side: 'home',
      position: 'GK',
      number: 1,
      goals: 0,
      assists: 0,
      shots: 0,
      shotsOnTarget: 0,
      chancesCreated: 0,
      saves: 5,
      goalsConceded: 0,
      claims: 1,
      passes: 18,
      passesCompleted: 15,
      tackles: 0,
      interceptions: 0,
      rating: 7.4,
    })
    const awayMid = makeStat({
      playerId: 'away:m1',
      sourceId: 'm1',
      name: '客队中场',
      side: 'away',
      position: 'CMF',
      number: 8,
      minutes: 28,
      onMinute: 62,
      goals: 0,
      assists: 0,
      shots: 1,
      shotsOnTarget: 0,
      chancesCreated: 2,
      passes: 22,
      passesCompleted: 19,
      tackles: 3,
      interceptions: 2,
      yellowCards: 1,
      rating: 6.5,
    })

    const rec = makeRecord([keeper, awayMid, mvp])
    const summary = buildMatchPlayerSummaries(rec)
    expect(summary.mvp?.name).toBe('林锋')
    expect(summary.homeAvgRating).toBe(8.0)
    expect(summary.awayAvgRating).toBe(6.5)
    expect(summary.home.map((p) => p.name)).toEqual(['林锋', '顾门神'])

    // 同分时抢断与拦截也计入影响力，高光后卫能够压过仅进 1 球的前锋当选 MVP
    const tiedCb = makeStat({
      playerId: 'home:cb2',
      sourceId: 'cb2',
      name: '零封中卫',
      position: 'CB',
      goals: 0,
      assists: 0,
      shots: 0,
      shotsOnTarget: 0,
      chancesCreated: 0,
      tackles: 4,
      tackleAttempts: 6,
      interceptions: 7,
      rating: 8.4,
    })
    const tiedSt = makeStat({
      playerId: 'home:st2',
      sourceId: 'st2',
      name: '单球前锋',
      position: 'CF',
      goals: 1,
      assists: 0,
      shots: 5,
      shotsOnTarget: 2,
      chancesCreated: 0,
      tackles: 0,
      tackleAttempts: 1,
      interceptions: 0,
      rating: 8.4,
    })
    expect(buildMatchPlayerSummaries(makeRecord([tiedSt, tiedCb])).mvp?.name).toBe('零封中卫')

    setGame({ ...originalGame, matchHistory: [rec], challengeHistory: [] })
    ui.reviewId = rec.id
    ui.reviewAutoOpen = true
    const html = renderReview()

    expect(html).toContain('球员评分与简要数据')
    expect(html).toContain('本场最佳')
    expect(html).toContain('林锋')
    expect(html).toContain('8.6')
    expect(html).toContain('2球 · 1助 · 射4(正3) · 造机会1 · 传20/24')
    expect(html).toContain('5扑救 · 零封 · 1摘球 · 传15/18')
    expect(html).toContain('均分 <b>8.0</b>')
    expect(html).toContain('均分 <b>6.5</b>')
    expect(html).toContain('替补')
    expect(html).toContain('<span class="mark yellow">黄</span>')
    expect(html).toContain('球员详细数据')
    expect(html).toContain('<th class="num">评分</th>')
    expect(html).toContain('<th class="num">助攻</th>')
    // 详细数据表按评分降序：林锋在顾门神和客队中场之前
    const tablePart = html.slice(html.indexOf('球员详细数据'))
    expect(tablePart.indexOf('林锋')).toBeLessThan(tablePart.indexOf('顾门神'))
    expect(tablePart.indexOf('顾门神')).toBeLessThan(tablePart.indexOf('客队中场'))
  })

  it('兼容旧战报缺省评分与按需加载中的单边精简战报', () => {
    const legacyHome: PlayerMatchStats = {
      playerId: 'home:old1',
      name: '老将前锋',
      side: 'home',
      minutes: 90,
      passes: 20,
      passesCompleted: 16,
      shots: 3,
      goals: 1,
      tackles: 1,
      interceptions: 0,
      distance: 900,
      staminaLeft: 50,
      touches: 28,
    }
    const deferredRec = makeRecord([legacyHome], { id: 'm-deferred', detailDeferred: true })
    const summary = buildMatchPlayerSummaries(deferredRec)
    expect(summary.mvp).toBeNull()
    expect(summary.home[0]?.rating).toBeUndefined()

    setGame({ ...originalGame, matchHistory: [deferredRec], challengeHistory: [] })
    ui.reviewId = deferredRec.id
    const html = renderReview()
    expect(html).toContain('老将前锋')
    expect(html).toContain('rating-pill r0')
    expect(html).toContain('对手球员明细加载中')
    expect(html).not.toContain('NaN')
  })

  it('实况引擎结算出的战报自动记录位置与评分，并同步进聊天分享战报弹窗', () => {
    const g = createInitialGame(19)
    const home = teamInputFromLineup(g.roster, g.lineup, { id: 'player', name: g.clubName, color: '#2474ff', accent: '#2474ff' })
    const away = teamInputFromAI(g.aiTeams[0])
    const engine = new PesEngine({ home, away, seed: 2026, knockout: false, durationSeconds: 180, noInjuries: true })
    const state = engine.simulate()
    const rec = createMatchRecord(g, state, {
      isLeague: false,
      mode: 'friendly',
      opponentId: g.aiTeams[0].id,
      opponentName: g.aiTeams[0].name,
      seed: 2026,
      homeAway: 'home',
    })

    const played = rec.playerStats.filter((p) => p.minutes > 0)
    expect(played.length).toBeGreaterThanOrEqual(22)
    for (const stat of played) {
      expect(stat.position).toBeTruthy()
      expect(stat.rating).toBeGreaterThanOrEqual(1)
      expect(stat.rating).toBeLessThanOrEqual(10)
    }

    const shared = buildChatSharedMatch(rec, { homeColor: '#2474ff', awayColor: '#e63946' })
    expect(shared.players?.length).toBe(played.length)
    expect(shared.players?.every((p) => typeof p.rating === 'number' && p.brief.length > 0)).toBe(true)

    const msg: ChatMessage = {
      id: 'chat-match-1',
      accountId: 'acc-1',
      username: 'coach',
      clubId: 'club-1',
      clubName: g.clubName,
      clubColor: '#2474ff',
      text: '[分享战报]',
      at: Date.now(),
      share: shared,
    }
    expect(isValidChatMessage(msg)).toBe(true)

    // 旧聊天消息不含 players 字段依然合法
    const legacyShare = { ...shared }
    delete legacyShare.players
    expect(isValidChatMessage({ ...msg, share: legacyShare })).toBe(true)

    // 非法 players 数据会被拒绝
    expect(isValidChatMessage({
      ...msg,
      share: { ...shared, players: [{ side: 'home', name: '坏数据', minutes: 90, rating: Number.NaN, brief: '' }] },
    })).toBe(false)

    // 聊天战报预览弹窗渲染球员评分与简要数据
    chatState.messages = [msg]
    ui.chatPreviewMsgId = msg.id
    const modalHtml = renderChatShareModal()
    expect(modalHtml).toContain('球员评分与简要数据')
    expect(modalHtml).toContain(shared.players![0].name)
    expect(modalHtml).toContain(shared.players![0].rating!.toFixed(1))
    expect(modalHtml).toContain(shared.players![0].brief)
  })
})
