import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAppServer, type AppServer } from '../server/app.ts'
import type { MatchJob, MatchJobResult } from '../server/match-job.ts'
import { BEIJING_OFFSET_MS, beijingDayIndex } from '../src/game/calendar.ts'
import { FORMATIONS } from '../src/game/data/formations.ts'
import {
  beijingDaySettleAtMs,
  dailyMinimumThresholds,
  extractMatchPerfs,
  findLatestSettledBeijingDay,
  selectTierDailyBestXI,
} from '../src/game/daily-best-xi.ts'
import { performanceRating } from '../src/game/match/performance.ts'
import { LEAGUE_REALTIME_MS } from '../src/game/match/time.ts'
import { advanceSeasonRound, catchUpSeason, playerFixture, simulateFixture } from '../src/game/season.ts'
import type {
  DailyMatchPlayerPerf,
  GameState,
  MatchTeamStats,
  PlayerMatchStats,
  Position,
} from '../src/game/types.ts'
import { createWorldGame } from '../src/game/world.ts'
import { assistantShareDetails } from '../server/chat-assistant-context.ts'
import {
  DEFAULT_BEST_XI_SHARE_TEXT,
  buildChatSharedBestXI,
  parseChatShareRequest,
  type ChatMessage,
} from '../src/game/chat.ts'
import { onlineState, chatState, refreshPublicWorld } from '../src/online.ts'
import { buildDailyBestXIShareText, renderBestXIPosterOverlay } from '../src/ui/best-xi-share.ts'
import { resolveBestXIEntryClub } from '../src/ui/daily-best-xi.ts'
import { renderChatDrawer, renderChatShareModal } from '../src/ui/screens/chat.ts'
import { renderSeason } from '../src/ui/screens/season.ts'
import { renderWorld } from '../src/ui/screens/world.ts'
import { setGame, ui } from '../src/ui/state.ts'
import { drainServerQueue } from './queued-server-helpers.ts'

afterEach(() => {
  onlineState.status = 'offline'
  chatState.messages = []
  ui.worldDivision = null
  ui.worldBestXITier = null
  ui.worldClubId = null
  ui.worldFixtureClubId = 'ALL'
  ui.chatOpen = false
  ui.chatPreviewMsgId = null
  ui.bestXiPoster = null
  vi.unstubAllGlobals()
})

function bjt(year: number, month: number, day: number, hour: number, minute = 0): number {
  return Date.UTC(year, month - 1, day, hour, minute) - BEIJING_OFFSET_MS
}

function makePerf(overrides: Partial<DailyMatchPlayerPerf> & { playerId: string; playedPosition: Position; rating: number }): DailyMatchPlayerPerf {
  const pos = overrides.playedPosition
  return {
    tier: 'champions',
    divisionId: 'champions',
    round: 1,
    dayIndex: 1,
    playerName: overrides.playerName ?? overrides.playerId,
    clubId: overrides.clubId ?? 'club-a',
    clubName: overrides.clubName ?? '星辰FC',
    clubColor: overrides.clubColor ?? '#3b82f6',
    preferredSide: overrides.preferredSide ?? 'center',
    naturalPositions: overrides.naturalPositions ?? {
      GK: pos === 'GK' ? 100 : 0,
      CB: pos === 'CB' ? 100 : 20,
      W: pos === 'W' ? 100 : 25,
      CM: pos === 'CM' ? 100 : 25,
      ST: pos === 'ST' ? 100 : 20,
    },
    minutes: 90,
    goals: 0,
    assists: 0,
    saves: pos === 'GK' ? 4 : 0,
    goalsConceded: 0,
    ...overrides,
  }
}

async function ratedMatchResult(job: MatchJob): Promise<MatchJobResult> {
  const emptyStats = (): MatchTeamStats => ({
    possession: 50, passes: 400, passesCompleted: 340, shots: 10, shotsOnTarget: 4, goals: 1,
    interceptions: 12, tackles: 15, fouls: 8, corners: 4, xg: 1.2, distance: 102000, yellowCards: 1, redCards: 0,
  })
  const makeSideStats = (team: MatchJob['home']['team'], side: 'home' | 'away'): PlayerMatchStats[] => {
    const formation = FORMATIONS[team.lineup.formationId]
    return team.lineup.starters.map((starter, idx) => {
      const player = team.players.find((p) => p.id === starter.playerId)
      const slot = formation.slots.find((s) => s.id === starter.slotId)
      const seedScore = ((job.seed + idx * 7 + (side === 'home' ? 3 : 5)) % 28) / 10
      const rating = Math.round(Math.min(9.8, 6.4 + seedScore) * 10) / 10
      const goals = slot?.position === 'ST' && idx % 2 === 0 ? 1 : 0
      const assists = slot?.position === 'CM' && idx % 3 === 0 ? 1 : 0
      return {
        playerId: `${side}:${starter.playerId}`,
        sourceId: starter.playerId,
        name: player?.name ?? starter.playerId,
        side,
        minutes: 90,
        passes: 40,
        passesCompleted: 35,
        shots: slot?.position === 'ST' ? 4 : 1,
        shotsOnTarget: slot?.position === 'ST' ? 2 : 0,
        tackles: slot?.position === 'CB' ? 4 : 1,
        tackleAttempts: slot?.position === 'CB' ? 5 : 2,
        interceptions: slot?.position === 'CB' ? 3 : 1,
        saves: slot?.position === 'GK' ? 4 : 0,
        goalsConceded: slot?.position === 'GK' ? 1 : 0,
        goals,
        assists,
        distance: 9800,
        staminaLeft: 65,
        touches: 48,
        rating,
      }
    })
  }
  const homeStats = makeSideStats(job.home.team, 'home')
  const awayStats = makeSideStats(job.away.team, 'away')
  const score = { home: 1, away: 1 }
  return {
    id: job.id,
    record: {
      id: job.id,
      seed: job.seed,
      createdAt: job.kickoffAt,
      seasonIndex: job.season,
      durationSeconds: 900,
      isLeague: true,
      round: job.round,
      homeId: job.home.team.id,
      awayId: job.away.team.id,
      homeName: job.home.team.name,
      awayName: job.away.team.name,
      score,
      result: 'draw',
      stats: { home: emptyStats(), away: emptyStats() },
      playerStats: [...homeStats, ...awayStats],
      skillStats: [],
      failureStats: [],
      keyEvents: [],
      instructions: [],
      lineup: job.home.team.lineup,
      opponentId: job.away.team.id,
      autoSimulated: true,
    },
    fixture: { score, matchId: job.id, scorers: [], assisters: [], autoSimulated: true },
    injuries: {},
    conditionLoss: {},
    appearances: Object.fromEntries([...job.home.team.players, ...job.away.team.players].map((p) => [p.id, 90])),
    cards: [],
  }
}

describe('每日最佳阵容评选与展示', () => {
  it('按位置与出场时长择优选出 11 人最佳阵型，屏蔽短时间替补刷分并准确聚合多场均分', () => {
    const doubleRound = (items: DailyMatchPlayerPerf[]) => [
      ...items,
      ...items.map((item) => ({ ...item, round: item.round + 1 })),
    ]
    const perfs: DailyMatchPlayerPerf[] = [
      ...doubleRound([
        // GK
        makePerf({ playerId: 'gk-1', playerName: '雷神门将', playedPosition: 'GK', playedRole: 'GK', rating: 8.4, clubId: 'c1', clubName: '皇家银河', saves: 9 }),
        makePerf({ playerId: 'gk-2', playerName: '替补门将', playedPosition: 'GK', playedRole: 'GK', rating: 7.2, clubId: 'c2', clubName: '蓝月竞技' }),
        // 2 CBs
        makePerf({ playerId: 'cb-1', playerName: '铁卫甲', playedPosition: 'CB', playedRole: 'CB', rating: 8.1, clubId: 'c1', clubName: '皇家银河' }),
        makePerf({ playerId: 'cb-2', playerName: '铁卫乙', playedPosition: 'CB', playedRole: 'CB', rating: 7.9, clubId: 'c3', clubName: '红魔联' }),
        // 2 Fullbacks + 2 Wingers (left & right)
        makePerf({ playerId: 'w-l1', playerName: '左闸飞翼', playedPosition: 'W', playedRole: 'FB', preferredSide: 'left', rating: 8.2, clubId: 'c2', clubName: '蓝月竞技' }),
        makePerf({ playerId: 'w-r1', playerName: '右闸铁骑', playedPosition: 'W', playedRole: 'FB', preferredSide: 'right', rating: 8.0, clubId: 'c4', clubName: '北境城' }),
        makePerf({ playerId: 'w-l2', playerName: '左路快马', playedPosition: 'W', playedRole: 'WING', preferredSide: 'left', rating: 8.5, clubId: 'c1', clubName: '皇家银河', goals: 1, assists: 2 }),
        makePerf({ playerId: 'w-r2', playerName: '右翼魔王', playedPosition: 'W', playedRole: 'WING', preferredSide: 'right', rating: 8.7, clubId: 'c3', clubName: '红魔联', goals: 2, assists: 1 }),
        // 3 CMs
        makePerf({ playerId: 'cm-1', playerName: '节拍器', playedPosition: 'CM', playedRole: 'CM', rating: 8.6, clubId: 'c2', clubName: '蓝月竞技', assists: 3 }),
        makePerf({ playerId: 'cm-2', playerName: '全能中场', playedPosition: 'CM', playedRole: 'CM', rating: 8.0, clubId: 'c4', clubName: '北境城', goals: 1 }),
        makePerf({ playerId: 'cm-3', playerName: '扫荡腰', playedPosition: 'CM', playedRole: 'CM', rating: 7.8, clubId: 'c5', clubName: '绿茵港' }),
        // Additional low-rated regular ST for comparison
        makePerf({ playerId: 'st-low', playerName: '普通前锋', playedPosition: 'ST', playedRole: 'ST', rating: 6.5, minutes: 90, clubId: 'c6', clubName: '黑马队' }),
      ]),
      // 1 Top ST playing 2 rounds (avg 8.8) + 1 single-match 10.0 outlier + 1 5-minute cameo ST
      makePerf({ playerId: 'st-1', playerName: '九号神锋', playedPosition: 'ST', playedRole: 'ST', round: 1, rating: 9.0, minutes: 90, clubId: 'c1', clubName: '皇家银河', goals: 2 }),
      makePerf({ playerId: 'st-1', playerName: '九号神锋', playedPosition: 'ST', playedRole: 'ST', round: 2, rating: 8.6, minutes: 90, clubId: 'c1', clubName: '皇家银河', goals: 1 }),
      makePerf({ playerId: 'st-onegame', playerName: '单场奇兵', playedPosition: 'ST', playedRole: 'ST', round: 1, rating: 9.9, minutes: 90, clubId: 'c5', clubName: '绿茵港', goals: 3 }),
      makePerf({ playerId: 'st-cameo', playerName: '五分钟奇兵', playedPosition: 'ST', playedRole: 'ST', round: 1, rating: 9.6, minutes: 5, clubId: 'c6', clubName: '黑马队', goals: 1 }),
    ]

    // 也覆盖 extractMatchPerfs 与边路首选（left vs right）的抽取
    const mockTeam = (id: string, name: string, color: string) => ({
      id,
      name,
      color,
      formationId: '4-4-2' as const,
      lineup: {
        formationId: '4-4-2' as const,
        starters: FORMATIONS['4-4-2'].slots.map((slot, i) => ({ slotId: slot.id, playerId: `${id}-p${i}`, role: slot.defaultRole })),
        bench: [],
        tactics: FORMATIONS['4-4-2'].defaultTactics,
      },
      players: FORMATIONS['4-4-2'].slots.map((slot, i) => ({
        id: `${id}-p${i}`,
        name: `${name}-${slot.label}`,
        foot: 'R' as const,
        positions: { GK: slot.position === 'GK' ? 100 : 0, CB: slot.position === 'CB' ? 100 : 20, W: slot.position === 'W' ? 100 : 20, CM: slot.position === 'CM' ? 100 : 20, ST: slot.position === 'ST' ? 100 : 20 },
      })),
    })
    const homeTeam = mockTeam('club-x', '晨星队', '#ef4444')
    const awayTeam = mockTeam('club-y', '夜幕队', '#10b981')
    const extracted = extractMatchPerfs({
      tier: 'division1',
      divisionId: 'division1',
      round: 3,
      dayIndex: 20789,
      homeTeam,
      awayTeam,
      playerStats: [{
        playerId: 'home:club-x-p1',
        sourceId: 'club-x-p1',
        name: '晨星队-左后卫',
        side: 'home',
        minutes: 90,
        passes: 30,
        passesCompleted: 26,
        shots: 1,
        shotsOnTarget: 0,
        tackles: 4,
        tackleAttempts: 5,
        interceptions: 3,
        saves: 0,
        goalsConceded: 0,
        goals: 0,
        assists: 1,
        distance: 9600,
        staminaLeft: 70,
        touches: 42,
      }],
    })
    expect(extracted).toHaveLength(1)
    expect(extracted[0]).toMatchObject({ playedPosition: 'W', preferredSide: 'left', assists: 1 })
    expect(extracted[0].rating).toBeGreaterThanOrEqual(6)

    const best = selectTierDailyBestXI({
      tier: 'champions',
      seasonIndex: 3,
      dayIndex: 20789,
      rounds: [1, 2, 3, 4, 5, 6],
      updatedAt: bjt(2026, 12, 2, 22, 10),
      perfs,
    })

    expect(best).not.toBeNull()
    expect(best!.players).toHaveLength(11)
    expect(new Set(best!.players.map((p) => p.playerId)).size).toBe(11)
    expect(best!.players[0].position).toBe('GK')
    expect(best!.players[0].playerId).toBe('gk-1')
    // 6 轮日最低门槛为 ≥2 场且 ≥150 分钟：单场 9.9 与 5 分钟 9.6 均被屏蔽
    expect(dailyMinimumThresholds(6)).toEqual({ minAppearances: 2, minMinutes: 150 })
    expect(best!.players.some((p) => p.playerId === 'st-cameo')).toBe(false)
    expect(best!.players.some((p) => p.playerId === 'st-onegame')).toBe(false)
    expect(best!.mvpPlayerId).toBe('st-1')

    const striker = best!.players.find((p) => p.playerId === 'st-1')!
    expect(striker.rating).toBe(8.8)
    expect(striker.appearances).toBe(2)
    expect(striker.goals).toBe(3)
    expect(striker.clubName).toBe('皇家银河')
  })

  it('高分前锋绝不会凭副位置熟练度挤占后卫、翼卫或中场槽位；同分 MVP 严格只给一人', () => {
    const basePerfs: DailyMatchPlayerPerf[] = [
      makePerf({ playerId: 'gk-real', playerName: '门神', playedPosition: 'GK', playedRole: 'GK', rating: 8.5, cleanSheet: true, saves: 6, naturalPositions: { GK: 96, CB: 0, W: 0, CM: 0, ST: 0 }, detailedPositions: { GK: 96 }, primaryDetailed: 'GK' }),
      makePerf({ playerId: 'cb-real-1', playerName: '正牌中卫一', playedPosition: 'CB', playedRole: 'CB', rating: 7.5, cleanSheet: true, tackles: 3, interceptions: 6, naturalPositions: { GK: 0, CB: 95, W: 60, CM: 65, ST: 45 }, detailedPositions: { CB: 95, LB: 55, RB: 55 }, primaryDetailed: 'CB' }),
      makePerf({ playerId: 'cb-real-2', playerName: '正牌中卫二', playedPosition: 'CB', playedRole: 'CB', rating: 7.3, cleanSheet: true, tackles: 2, interceptions: 5, naturalPositions: { GK: 0, CB: 94, W: 58, CM: 62, ST: 40 }, detailedPositions: { CB: 94, LB: 50, RB: 52 }, primaryDetailed: 'CB' }),
      makePerf({ playerId: 'fb-real-l', playerName: '正牌左后卫', playedPosition: 'W', playedRole: 'FB', preferredSide: 'left', rating: 7.1, cleanSheet: true, tackles: 2, interceptions: 4, naturalPositions: { GK: 0, CB: 55, W: 93, CM: 50, ST: 55 }, detailedPositions: { LB: 95, LMF: 62, RMF: 55, LWF: 52, RWF: 50 }, primaryDetailed: 'LB' }),
      makePerf({ playerId: 'fb-real-r', playerName: '正牌右后卫', playedPosition: 'W', playedRole: 'FB', preferredSide: 'right', rating: 7.2, cleanSheet: true, tackles: 2, interceptions: 4, naturalPositions: { GK: 0, CB: 58, W: 94, CM: 52, ST: 60 }, detailedPositions: { RB: 96, RMF: 64, LMF: 55, RWF: 54, LWF: 50 }, primaryDetailed: 'RB' }),
      makePerf({ playerId: 'wing-real-l', playerName: '正牌左边锋', playedPosition: 'W', playedRole: 'WING', preferredSide: 'left', rating: 7.4, naturalPositions: { GK: 0, CB: 40, W: 92, CM: 60, ST: 70 }, detailedPositions: { LWF: 94, LMF: 88, LB: 50, RB: 48 }, primaryDetailed: 'LWF' }),
      makePerf({ playerId: 'wing-real-r', playerName: '正牌右边锋', playedPosition: 'W', playedRole: 'WING', preferredSide: 'right', rating: 7.5, naturalPositions: { GK: 0, CB: 42, W: 93, CM: 62, ST: 71 }, detailedPositions: { RWF: 95, RMF: 90, RB: 52, LB: 48 }, primaryDetailed: 'RWF' }),
      makePerf({ playerId: 'cm-real-1', playerName: '正牌中场一', playedPosition: 'CM', playedRole: 'CM', rating: 7.6, naturalPositions: { GK: 0, CB: 60, W: 58, CM: 95, ST: 65 }, detailedPositions: { CMF: 95, DMF: 88, AMF: 82 }, primaryDetailed: 'CMF' }),
      makePerf({ playerId: 'cm-real-2', playerName: '正牌中场二', playedPosition: 'CM', playedRole: 'CM', rating: 7.7, naturalPositions: { GK: 0, CB: 58, W: 55, CM: 92, ST: 68 }, detailedPositions: { AMF: 94, CMF: 88 }, primaryDetailed: 'AMF' }),
      // 两名展示评分完全同为 9.5 的高分前锋，验证同分只给 1 个 MVP，且其余高分前锋不挤占后卫/中场
      makePerf({ playerId: 'st-top-1', playerName: '超级前锋一', playedPosition: 'ST', playedRole: 'ST', rating: 9.5, goals: 4, assists: 1, naturalPositions: { GK: 0, CB: 49, W: 70, CM: 65, ST: 97 }, detailedPositions: { CF: 98, LB: 58, RB: 59, LMF: 68, RMF: 70, LWF: 65, RWF: 67 }, primaryDetailed: 'CF' }),
      makePerf({ playerId: 'st-top-2', playerName: '超级前锋二', playedPosition: 'ST', playedRole: 'ST', rating: 9.5, goals: 2, assists: 0, naturalPositions: { GK: 0, CB: 48, W: 69, CM: 64, ST: 96 }, detailedPositions: { CF: 97, LB: 56, RB: 57, LMF: 69, RMF: 66 }, primaryDetailed: 'CF' }),
      makePerf({ playerId: 'st-top-3', playerName: '高分前锋三', playedPosition: 'ST', playedRole: 'ST', rating: 9.2, goals: 2, naturalPositions: { GK: 0, CB: 47, W: 68, CM: 66, ST: 95 }, detailedPositions: { CF: 95, LB: 54, RB: 54, LMF: 65, RMF: 68 }, primaryDetailed: 'CF' }),
      makePerf({ playerId: 'st-top-4', playerName: '高分前锋四', playedPosition: 'ST', playedRole: 'ST', rating: 8.9, goals: 2, naturalPositions: { GK: 0, CB: 46, W: 67, CM: 68, ST: 94 }, detailedPositions: { CF: 94, LB: 52, RB: 52, LMF: 64, RMF: 67 }, primaryDetailed: 'CF' }),
    ]
    const perfs = [...basePerfs, ...basePerfs.map((p) => ({ ...p, round: 2 }))]

    const best = selectTierDailyBestXI({
      tier: 'champions',
      seasonIndex: 3,
      dayIndex: 20789,
      rounds: [14, 15, 16, 17, 18, 19],
      updatedAt: bjt(2026, 12, 2, 22, 10),
      perfs,
    })!

    expect(best.players).toHaveLength(11)
    expect(best.players.filter((p) => p.position === 'ST').map((p) => p.playerId)).toEqual(['st-top-1', 'st-top-2'])
    expect(best.players.some((p) => p.playerId === 'st-top-3' || p.playerId === 'st-top-4')).toBe(false)
    expect(best.players.find((p) => p.slotId === 'lb')?.playerId).toBe('fb-real-l')
    expect(best.players.find((p) => p.slotId === 'rb')?.playerId).toBe('fb-real-r')
    expect(best.players.filter((p) => p.position === 'CB').map((p) => p.playerId).sort()).toEqual(['cb-real-1', 'cb-real-2'])
    // 同分 9.5 严格只选出 1 名 MVP，且渲染只出现 1 枚 MVP 徽标与 1 颗星
    expect(best.mvpPlayerId).toBe('st-top-1')
    const game = createWorldGame(9055, 'north', '测试队', bjt(2026, 12, 2, 10, 0))
    game.world!.dailyBestXI = { champions: best }
    setGame(game)
    ui.worldDivision = 'champions'
    const html = renderWorld()
    expect(html.match(/bxi-mvp-tag/g)).toHaveLength(1)
    expect(html.match(/bxi-mvp-star/g)).toHaveLength(1)
  })

  it('分位置 performanceRating：门将大比分丢球扣分、零封高扑救率加分；中卫看重零封与断拦而非单靠进球', () => {
    const baseStat: PlayerMatchStats = {
      playerId: 'home:p1',
      sourceId: 'p1',
      name: '测试球员',
      side: 'home',
      minutes: 90,
      passes: 12,
      passesCompleted: 10,
      shots: 0,
      shotsOnTarget: 0,
      tackles: 0,
      tackleAttempts: 0,
      interceptions: 0,
      saves: 0,
      goalsConceded: 0,
      goals: 0,
      assists: 0,
      distance: 9500,
      staminaLeft: 70,
      touches: 25,
    }
    const cleanGk = performanceRating({ ...baseStat, saves: 6, goalsConceded: 0, xgConceded: 1.5 }, { role: 'GK', teamGoalsConceded: 0 })!
    const hammeredGk = performanceRating({ ...baseStat, saves: 15, goalsConceded: 15, xgConceded: 8.0 }, { role: 'GK', teamGoalsConceded: 15 })!
    expect(cleanGk).toBeGreaterThanOrEqual(8.0)
    expect(hammeredGk).toBeLessThan(5.0)
    expect(cleanGk).toBeGreaterThan(hammeredGk + 3.0)

    const ironCb = performanceRating({ ...baseStat, tackles: 3, tackleAttempts: 14, interceptions: 6, passes: 14, passesCompleted: 12, goals: 0 }, { role: 'CB', teamGoalsConceded: 0, teamGoalsScored: 1 })!
    const leakyScoringCb = performanceRating({ ...baseStat, tackles: 0, tackleAttempts: 1, interceptions: 2, shots: 2, shotsOnTarget: 1, goals: 1 }, { role: 'CB', teamGoalsConceded: 6, teamGoalsScored: 1 })!
    expect(ironCb).toBeGreaterThanOrEqual(8.3)
    expect(leakyScoringCb).toBeLessThan(6.5)
    expect(ironCb).toBeGreaterThan(leakyScoringCb + 2.0)

    // 攻防位置评分平衡：零封铁闸中卫/攻防兼备边卫能超越 1-2 球前锋；哑火前锋不能靠传球刷出高分；帽子戏法前锋至少 9.7，带球破门的铁闸中卫同样可达顶级满分档。
    const blankSt = performanceRating({ ...baseStat, shots: 4, shotsOnTarget: 2, chancesCreated: 1, passes: 25, passesCompleted: 20, interceptions: 2 }, { role: 'ST', teamGoalsConceded: 1, teamGoalsScored: 0 })!
    const oneGoalSt = performanceRating({ ...baseStat, goals: 1, shots: 3, shotsOnTarget: 2, chancesCreated: 1, passes: 25, passesCompleted: 20, interceptions: 2 }, { role: 'ST', teamGoalsConceded: 0, teamGoalsScored: 1 })!
    const twoGoalSt = performanceRating({ ...baseStat, goals: 2, shots: 5, shotsOnTarget: 4, chancesCreated: 1, passes: 25, passesCompleted: 20, interceptions: 2 }, { role: 'ST', teamGoalsConceded: 1, teamGoalsScored: 2 })!
    const pureHatTrickSt = performanceRating({ ...baseStat, goals: 3, shots: 4, shotsOnTarget: 3, passes: 3, passesCompleted: 2 }, { role: 'ST', teamGoalsConceded: 1, teamGoalsScored: 3 })!
    const hatTrickSt = performanceRating({ ...baseStat, goals: 3, assists: 1, shots: 5, shotsOnTarget: 4, chancesCreated: 2, passes: 25, passesCompleted: 20 }, { role: 'ST', teamGoalsConceded: 1, teamGoalsScored: 4 })!
    const topFb = performanceRating({ ...baseStat, tackles: 2, tackleAttempts: 6, interceptions: 3, assists: 1, chancesCreated: 2, xa: 0.4, passes: 15, passesCompleted: 13 }, { role: 'FB', teamGoalsConceded: 0, teamGoalsScored: 2 })!
    const monsterCb = performanceRating({ ...baseStat, tackles: 4, tackleAttempts: 14, interceptions: 8, goals: 1, shots: 1, shotsOnTarget: 1, passes: 15, passesCompleted: 14 }, { role: 'CB', teamGoalsConceded: 0, teamGoalsScored: 2 })!
    expect(blankSt).toBeLessThanOrEqual(6.4)
    expect(oneGoalSt).toBeGreaterThanOrEqual(7.3)
    expect(twoGoalSt).toBeGreaterThanOrEqual(8.4)
    expect(pureHatTrickSt).toBeGreaterThanOrEqual(9.7)
    expect(hatTrickSt).toBeGreaterThanOrEqual(9.9)
    expect(ironCb).toBeGreaterThan(oneGoalSt)
    expect(ironCb).toBeGreaterThan(twoGoalSt)
    expect(topFb).toBeGreaterThan(twoGoalSt)
    expect(monsterCb).toBeGreaterThanOrEqual(pureHatTrickSt)
  })

  it('北京时间 22:30 统一公布三级全服每日最佳阵容，22:30 前（含 22:10 赛果公布后）不提前泄露并跨重启持久化', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-bestxi-'))
    let clock = bjt(2026, 12, 2, 9, 50)
    let app: AppServer | undefined

    async function start() {
      app = createAppServer({
        dataDir: dir,
        tickMs: 0,
        now: () => clock,
        matchQueue: { intervalMs: 0, compute: ratedMatchResult },
      })
      await new Promise<void>((resolve) => app!.server.listen(0, '127.0.0.1', resolve))
      return `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
    }

    let base = await start()
    const register = async (username: string, clubId: string) => {
      const r = await fetch(`${base}/api/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, clubId, password: 'secret123' }),
      })
      expect(r.status).toBe(201)
      return r.json() as Promise<{ token: string; game: GameState }>
    }

    try {
      const a = await register('coach_xi_1', 'd2n_01')
      const b = await register('coach_xi_2', 'd2s_01')
      const day0Index = beijingDayIndex(a.game.season.startedAt)
      expect(beijingDaySettleAtMs(day0Index)).toBe(bjt(2026, 12, 2, 22, 30))

      // 推进到当天 18:15（尚未踢到 22:00）：不应产生当天 Best XI
      clock = bjt(2026, 12, 2, 18, 15)
      await drainServerQueue(app!, dir, clock)
      let gameRes = await (await fetch(`${base}/api/game`, { headers: { Authorization: `Bearer ${a.token}` } })).json() as { game: GameState }
      let worldRes = await (await fetch(`${base}/api/world/teams`, { headers: { Authorization: `Bearer ${a.token}`, 'X-FM-World-Summary': '1' } })).json() as { dailyBestXI?: GameState['world'] extends infer W ? W extends { dailyBestXI?: infer B } ? B : never : never }
      expect(gameRes.game.world?.dailyBestXI?.champions?.dayIndex).not.toBe(day0Index)
      expect(worldRes.dailyBestXI?.division2?.dayIndex).not.toBe(day0Index)

      // 22:05 直播窗口中（22:00 开球后未满 10 分钟）：仍不提前更新当天 Best XI
      clock = bjt(2026, 12, 2, 22, 5)
      await drainServerQueue(app!, dir, clock)
      worldRes = await (await fetch(`${base}/api/world/teams`, { headers: { Authorization: `Bearer ${b.token}`, 'X-FM-World-Summary': '1' } })).json()
      expect(worldRes.dailyBestXI?.champions?.dayIndex).not.toBe(day0Index)

      // 22:10:01（22:00 赛果已公布但尚未到 22:30）：仍不提前公布当天 Best XI
      clock = bjt(2026, 12, 2, 22, 0) + LEAGUE_REALTIME_MS + 1000
      await drainServerQueue(app!, dir, clock)
      worldRes = await (await fetch(`${base}/api/world/teams`, { headers: { Authorization: `Bearer ${b.token}`, 'X-FM-World-Summary': '1' } })).json()
      expect(worldRes.dailyBestXI?.champions?.dayIndex).not.toBe(day0Index)
      expect(worldRes.dailyBestXI?.division1?.dayIndex).not.toBe(day0Index)
      expect(worldRes.dailyBestXI?.division2?.dayIndex).not.toBe(day0Index)

      // 22:29:59：距离 22:30 公布节点差 1 秒，仍不公布
      clock = bjt(2026, 12, 2, 22, 30) - 1000
      await drainServerQueue(app!, dir, clock)
      worldRes = await (await fetch(`${base}/api/world/teams`, { headers: { Authorization: `Bearer ${b.token}`, 'X-FM-World-Summary': '1' } })).json()
      expect(worldRes.dailyBestXI?.champions?.dayIndex).not.toBe(day0Index)

      // 22:30:00 到达每日最佳阵容公布节点：三个级别全部更新当日 11 人最佳阵容
      clock = bjt(2026, 12, 2, 22, 30)
      await drainServerQueue(app!, dir, clock)

      gameRes = await (await fetch(`${base}/api/game`, { headers: { Authorization: `Bearer ${a.token}` } })).json() as { game: GameState }
      worldRes = await (await fetch(`${base}/api/world/teams`, { headers: { Authorization: `Bearer ${a.token}`, 'X-FM-World-Summary': '1' } })).json()

      for (const tier of ['champions', 'division1', 'division2'] as const) {
        const tierXI = worldRes.dailyBestXI?.[tier]
        expect(tierXI).toBeDefined()
        expect(tierXI!.tier).toBe(tier)
        expect(tierXI!.players).toHaveLength(11)
        expect(tierXI!.dateLabel).toBe('2026-12-02')
        expect(tierXI!.updatedAt).toBe(bjt(2026, 12, 2, 22, 30))
        expect(tierXI!.avgRating).toBeGreaterThanOrEqual(6)
        for (const player of tierXI!.players) {
          expect(player.clubName.length).toBeGreaterThan(0)
          expect(player.rating).toBeGreaterThan(0)
        }
      }
      expect(gameRes.game.world?.dailyBestXI).toEqual(worldRes.dailyBestXI)

      // 重启服务器后仍持久化保留
      await app!.shutdown()
      base = await start()
      const afterRestart = await (await fetch(`${base}/api/world/teams`, { headers: { Authorization: `Bearer ${a.token}`, 'X-FM-World-Summary': '1' } })).json()
      expect(afterRestart.dailyBestXI).toEqual(worldRes.dailyBestXI)

      // 赛季页面与世界页面均正确渲染 11 人阵容图 + 队名 + 评分
      setGame(gameRes.game)
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => afterRestart }))
      onlineState.status = 'online'
      await refreshPublicWorld()

      const seasonHtml = renderSeason()
      expect(seasonHtml).toContain('先锋联赛 · 每日最佳阵容')
      expect(seasonHtml).toContain('22:30 更新')
      expect(seasonHtml.match(/class="bxi-node/g)).toHaveLength(11)
      expect(seasonHtml).toContain('class="bxi-badge num-text"')
      expect(seasonHtml).toContain('class="bxi-cname"')

      ui.worldDivision = 'champions'
      const worldHtml = renderWorld()
      expect(worldHtml).toContain('冠军联赛 · 每日最佳阵容')
      expect(worldHtml).toContain('data-best-xi-tier="champions"')
      expect(worldHtml).toContain('data-best-xi-tier="division1"')
      expect(worldHtml).toContain('data-best-xi-tier="division2"')
      expect(worldHtml.match(/class="bxi-node/g)).toHaveLength(11)
      expect(seasonHtml).toContain('data-action="chat-share-best-xi"')
      expect(seasonHtml).toContain('data-action="best-xi-poster"')
      expect(seasonHtml).toContain('data-action="best-xi-copy-text"')
      expect(worldHtml).toContain('data-action="chat-share-best-xi"')

      vi.unstubAllGlobals()

      // 每日最佳阵容分享：文字榜单构建 + 服务端权威聊天卡片 + 重启持久化 + 弹窗渲染
      expect(parseChatShareRequest({ kind: 'best-xi', tier: 'champions' })).toEqual({ kind: 'best-xi', tier: 'champions' })
      expect(parseChatShareRequest({ kind: 'best-xi', tier: 'invalid' })).toBe('invalid')

      const d2Best = worldRes.dailyBestXI!.division2!
      const shareText = buildDailyBestXIShareText(d2Best, (entry) => resolveBestXIEntryClub(entry, gameRes.game.world, afterRestart))
      expect(shareText).toContain('【FM 世界 · 先锋联赛 每日最佳阵容】')
      expect(shareText).toContain('今日 MVP：')
      expect(shareText).toContain(d2Best.dateLabel)
      expect(shareText).toContain('22:30')

      const shareRes = await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${a.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: '', share: { kind: 'best-xi', tier: 'division2', avgRating: 99.9 } }),
      })
      expect(shareRes.status).toBe(200)
      const shareBody = await shareRes.json() as { ok: boolean; message: ChatMessage }
      expect(shareBody.message.text).toBe(DEFAULT_BEST_XI_SHARE_TEXT)
      expect(shareBody.message.share?.kind).toBe('best-xi')
      if (shareBody.message.share?.kind === 'best-xi') {
        expect(shareBody.message.share.tier).toBe('division2')
        expect(shareBody.message.share.avgRating).toBe(d2Best.avgRating)
        expect(shareBody.message.share.players).toHaveLength(11)
        const details = assistantShareDetails(shareBody.message.share)
        expect(details).toMatchObject({ kind: 'best-xi', tier: 'division2', avgRating: d2Best.avgRating })
      }

      // 在聊天抽屉与详情弹窗中正确渲染最佳阵容卡片与 11 人球场图
      chatState.messages = [shareBody.message]
      ui.chatOpen = true
      const drawerHtml = renderChatDrawer()
      expect(drawerHtml).toContain('data-action="chat-pick-best-xi"')
      expect(drawerHtml).toContain('chat-embed-best-xi')
      expect(drawerHtml).toContain('查看阵容图')
      ui.chatPreviewMsgId = shareBody.message.id
      const modalHtml = renderChatShareModal()
      expect(modalHtml).toContain('share-preview-modal is-wide')
      expect(modalHtml).toContain('今日 MVP：')
      expect(modalHtml.match(/class="bxi-node/g)).toHaveLength(11)
      expect(modalHtml).toContain('data-action="best-xi-poster"')
      expect(modalHtml).toContain('data-action="best-xi-copy-text"')
      ui.bestXiPoster = {
        tier: 'division2',
        title: '先锋联赛 · 每日最佳阵容',
        dateLabel: d2Best.dateLabel,
        seasonIndex: d2Best.seasonIndex,
        fileName: 'best-xi.png',
        dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk',
        copyText: shareText,
      }
      const posterHtml = renderBestXIPosterOverlay()
      expect(posterHtml).toContain('bxi-poster-img')
      expect(posterHtml).toContain('download="best-xi.png"')
      expect(posterHtml).toContain('data-action="best-xi-poster-copy"')
      expect(posterHtml).toContain('data-action="chat-share-best-xi"')
      ui.bestXiPoster = null
      ui.chatPreviewMsgId = null
      ui.chatOpen = false

      // 重启服务器后最佳阵容聊天卡片完整保留
      await app!.shutdown()
      base = await start()
      const chatAfterRestart = await (await fetch(`${base}/api/chat`, { headers: { Authorization: `Bearer ${a.token}` } })).json() as { messages: ChatMessage[] }
      expect(chatAfterRestart.messages.some((m) => m.id === shareBody.message.id && m.share?.kind === 'best-xi')).toBe(true)
    } finally {
      await app?.shutdown()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('未到 22:30 公布每日最佳阵容前，分享请求返回 400 且 buildChatSharedBestXI 返回 null', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-bxi-share-empty-'))
    const clock = bjt(2026, 12, 2, 14, 0)
    const app = createAppServer({ dataDir: dir, tickMs: 0, now: () => clock })
    await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
    try {
      const reg = await fetch(`${base}/api/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'bxi_empty_coach', clubId: 'd2n_01', password: 'secret123' }),
      })
      const { token, game } = await reg.json() as { token: string; game: GameState }
      expect(buildChatSharedBestXI(game.world, 'champions')).toBeNull()
      const res = await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: '', share: { kind: 'best-xi', tier: 'champions' } }),
      })
      expect(res.status).toBe(400)
    } finally {
      await app.shutdown()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('单机存档推进经过 22:00 轮次后生成三级最佳阵容并清理旧日明细缓存，赛季/世界页面无数据时展示引导提示', () => {
    const startClock = bjt(2026, 12, 2, 10, 0)
    const game = createWorldGame(9012, 'north', '单机雄狮', startClock)
    // 刚开季未公布前展示优雅空态
    setGame(game)
    expect(renderSeason()).toContain('每日北京时间 22:30 自动评选并公布 11 人最佳阵容')
    expect(renderWorld()).toContain('每日北京时间 22:30 自动评选并公布 11 人最佳阵容')

    // 推进到当天 22:15 以后（覆盖 10:00, 14:00, 18:00, 22:00 共 4 轮）
    const day0 = beijingDayIndex(game.season.startedAt)
    const after22 = bjt(2026, 12, 2, 22, 15)
    expect(findLatestSettledBeijingDay(game.world!, 'division2', bjt(2026, 12, 2, 18, 15))).toBeNull()

    catchUpSeason(game, after22)
    // Round 4 (22:00) 尚未开踢前不应提前结算当天最佳阵容
    expect(game.world?.dailyBestXI).toBeUndefined()

    // 玩家踢完 22:00 的第 4 轮并完成本轮结算，立刻生成当日三级最佳阵容
    const r4 = playerFixture(game, 4)
    if (r4 && !r4.played) simulateFixture(game, r4, true, after22)
    const adv = advanceSeasonRound(game, after22)
    expect(adv.ok).toBe(true)

    expect(game.world?.dailyBestXI?.champions?.players).toHaveLength(11)
    expect(game.world?.dailyBestXI?.division1?.players).toHaveLength(11)
    expect(game.world?.dailyBestXI?.division2?.players).toHaveLength(11)
    expect(game.world?.dailyBestXI?.division2?.dayIndex).toBe(day0)
    // 已定稿当天的逐场评分缓存已自动回收
    expect(game.world?.dailyBestXIPerf?.[day0]).toBeUndefined()

    setGame(game)
    expect(renderSeason().match(/class="bxi-node/g)).toHaveLength(11)
    ui.worldBestXITier = 'division1'
    const worldD1 = renderWorld()
    expect(worldD1).toContain('精英联赛 · 每日最佳阵容')
    expect(worldD1.match(/class="bxi-node/g)).toHaveLength(11)
  })
})
