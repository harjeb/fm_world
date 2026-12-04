import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  advanceWorldSeason,
  buildOwnerlessTeams,
  computeWorldTable,
  createOwnerlessWorld,
  createWorldGameFromWorld,
  ensurePromotionPlayoff,
  expandWorldConference,
  hasDualD1,
  ownerlessWorldFromClub,
  worldForClub,
} from '../src/game/world.ts'
import { seedAIClubs } from '../src/game/ai-club.ts'
import { postseasonStartAt, seasonEndAt } from '../src/game/calendar.ts'
import {
  d1PromotionQualifiers,
  paysSeasonCupAppearanceGold,
  seasonCupChampions,
} from '../src/game/season-cups.ts'
import { applyCupCeilingReward } from '../src/game/cup-rewards.ts'
import {
  chooseBoardAmbition,
  projectNextSeasonTier,
  refreshOffseasonBoardPreview,
} from '../src/game/board.ts'
import { MatchQueue } from '../server/match-queue.ts'
import { MatchScheduler } from '../server/match-scheduler.ts'
import { emptyMatchBook, seasonCupJobId, type MatchJob, type MatchJobResult } from '../server/match-job.ts'
import { cupRoundLabel, kickoffTimeLabel, seasonCupRoundLabel } from '../src/ui/format.ts'
import { renderSeasonCups } from '../src/ui/season-cup-view.ts'
import { renderSeason } from '../src/ui/screens/season.ts'
import { renderWorld } from '../src/ui/screens/world.ts'
import { game as uiGame, setGame } from '../src/ui/state.ts'
import type { MatchRecord, WorldState } from '../src/game/types.ts'

const queues: MatchQueue[] = []
const dirs: string[] = []

afterEach(() => {
  while (queues.length) queues.pop()!.close()
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true })
})

function finishAllDivisions(world: WorldState, zonePointsBias?: Record<string, number>): void {
  const names = new Map(world.clubs.map((c) => [c.id, c.name]))
  for (const div of world.divisions) {
    for (const fx of div.fixtures) {
      fx.played = true
      fx.score = { home: 1, away: 0 }
    }
    div.table = computeWorldTable(div.clubIds!, div.fixtures, names)
    if (zonePointsBias && div.divisionId && zonePointsBias[div.divisionId] !== undefined) {
      const bonus = zonePointsBias[div.divisionId]
      div.table.forEach((row, idx) => {
        row.points = bonus + (20 - idx) * 2
        row.gf = 40 + (20 - idx)
        row.ga = 20
      })
    }
    div.finished = true
    div.round = 38
    div.champion = div.table[0]?.teamId ?? null
  }
}

function createDualD1World(seed = 505): WorldState {
  const start = Date.UTC(2026, 10, 14, 14)
  const { world: s1 } = createOwnerlessWorld(seed, start)
  expandWorldConference(s1, seed)
  expandWorldConference(s1, seed)
  finishAllDivisions(s1)
  const repId = 'd2n_01'
  const g = createWorldGameFromWorld(s1, repId, seed, start, [], [])
  g.world = worldForClub(s1, repId)
  g.season = g.world.divisions.find((d) => d.clubIds?.includes('player'))!
  g.aiTeams = Object.values(buildOwnerlessTeams(s1, seed)).filter((t) => t.id !== repId)
  const res = advanceWorldSeason(g, seasonEndAt(start) + 1000, new Set(), false)
  expect(res.ok).toBe(true)
  const s2 = ownerlessWorldFromClub(g.world!, repId)
  expect(hasDualD1(s2)).toBe(true)
  return s2
}

describe('双区精英联赛第 2 名主客场两回合升级附加赛', () => {
  it('MatchScheduler 自动排期主客场两回合附加赛（首回合平局、次回合总分战平点球决胜），低分方胜出升冠联且不发金币/奖杯', async () => {
    const world = createDualD1World(601)
    finishAllDivisions(world, { 'd1-north': 120, 'd1-south': 30 })

    const d1NorthSecond = world.divisions.find((d) => d.divisionId === 'd1-north')!.table[1].teamId
    const d1SouthSecond = world.divisions.find((d) => d.divisionId === 'd1-south')!.table[1].teamId
    const qual = d1PromotionQualifiers(world)!
    expect(qual.seeded.row.teamId).toBe(d1NorthSecond)
    expect(qual.unseeded.row.teamId).toBe(d1SouthSecond)
    expect(qual.leg1HomeId).toBe(d1SouthSecond)
    expect(qual.leg1AwayId).toBe(d1NorthSecond)

    const teams = buildOwnerlessTeams(world, 601)
    const aiClubs = seedAIClubs(world, 601)
    const postStart = postseasonStartAt(world.seasonStartedAt)
    const endAt = seasonEndAt(world.seasonStartedAt)

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-d1-promo-'))
    dirs.push(dir)
    const seenJobs: MatchJob[] = []
    const queue = new MatchQueue(dir, {
      intervalMs: 0,
      compute: async (job): Promise<MatchJobResult> => {
        seenJobs.push(job)
        const comp = job.competition
        if (comp?.cupId === 'd1-promotion') {
          if (comp.leg === 1) {
            return {
              id: job.id,
              record: { id: job.id, score: { home: 1, away: 1 }, playerStats: [] } as unknown as MatchRecord,
              fixture: { score: { home: 1, away: 1 }, matchId: job.id },
              injuries: {},
              conditionLoss: {},
              appearances: {},
              cards: [],
            }
          }
          // 次回合再踢 1:1（两回合总比分 2:2），点球客队（常规赛积分更低的 d1SouthSecond）4:5 胜出！
          return {
            id: job.id,
            record: { id: job.id, score: { home: 1, away: 1 }, shootout: { home: 4, away: 5 }, playerStats: [] } as unknown as MatchRecord,
            fixture: { score: { home: 1, away: 1 }, shootout: { home: 4, away: 5 }, matchId: job.id },
            injuries: {},
            conditionLoss: {},
            appearances: {},
            cards: [],
          }
        }
        const isGroup = comp?.stage === 'group'
        const score = isGroup ? { home: 1, away: 0 } : { home: 2, away: 1 }
        return {
          id: job.id,
          record: { id: job.id, score, playerStats: [] } as unknown as MatchRecord,
          fixture: { score, matchId: job.id },
          injuries: {},
          conditionLoss: {},
          appearances: {},
          cards: [],
        }
      },
    })
    queues.push(queue)

    const scheduler = new MatchScheduler(
      queue,
      { seed: 601, world, teams, aiClubs, matchBook: emptyMatchBook() },
      (id) => (teams[id] ? { team: structuredClone(teams[id]), injuries: {}, suspended: [], medical: 1, ai: true } : null),
      () => {},
      true,
    )

    expect(scheduler.refresh(postStart + 60_000)).toBe(true)
    const d1Promo = world.seasonCups!.cups.find((c) => c.id === 'd1-promotion')!
    const d2Promo = world.seasonCups!.cups.find((c) => c.id === 'promotion')!
    expect(d1Promo).toBeTruthy()
    expect(d2Promo).toBeTruthy()
    expect(d1Promo.dates).toEqual([postStart + 4 * 3600_000, postStart + 12 * 3600_000])
    expect(d1Promo.rounds).toHaveLength(1)
    expect(d1Promo.rounds[0].leg).toBe(1)
    expect(d1Promo.rounds[0].fixtures[0].homeId).toBe(d1SouthSecond)
    expect(d1Promo.rounds[0].fixtures[0].awayId).toBe(d1NorthSecond)
    expect(paysSeasonCupAppearanceGold(d1Promo.rounds[0].fixtures[0])).toBe(false)
    expect(world.promotionPlayoff?.d1Playoff?.finished).toBe(false)

    // 按全部 5 个赛后时段推进（D2 升级杯 5 轮 + D1 附加赛在第 1、5 时段同步开踢）
    for (const date of d2Promo.dates) {
      scheduler.refresh(date - 30 * 60_000)
      const queued = [...queue.entries.values()].filter((e) => e.status === 'queued').length
      for (let i = 0; i < queued; i++) await queue.pump(date - 30 * 60_000)
      scheduler.refresh(date + 600_000)
    }

    const d1Jobs = seenJobs.filter((j) => j.competition?.cupId === 'd1-promotion')
    expect(d1Jobs).toHaveLength(2)
    expect(d1Jobs[0].competition?.leg).toBe(1)
    expect(d1Jobs[0].competition?.extraTimeVersion).toBeUndefined()
    expect(d1Jobs[1].competition?.leg).toBe(2)
    expect(d1Jobs[1].competition?.extraTimeVersion).toBe(1)
    expect(d1Jobs[1].competition?.aggregateOffset).toEqual({ home: 1, away: 1 })

    expect(d1Promo.rounds).toHaveLength(2)
    expect(d1Promo.championId).toBe(d1SouthSecond)
    expect(d1Promo.promotedIds).toEqual([d1SouthSecond])
    expect(world.promotionPlayoff?.d1Playoff?.finished).toBe(true)
    expect(world.promotionPlayoff?.d1Playoff?.winnerId).toBe(d1SouthSecond)

    // 不发放金币奖励
    for (const round of d1Promo.rounds) {
      for (const fx of round.fixtures) {
        const jobId = seasonCupJobId(world.seasonIndex, 'd1-promotion', fx.id)
        expect(aiClubs[fx.homeId].seasonCupGoldClaims?.[`match:${jobId}`]).toBeUndefined()
        expect(aiClubs[fx.awayId].seasonCupGoldClaims?.[`match:${jobId}`]).toBeUndefined()
      }
    }

    // 轮次标签与无历届冠军校验
    expect(cupRoundLabel(1, 2, false, 'knockout', 1, 'd1-promotion')).toBe('首回合')
    expect(cupRoundLabel(2, 2, false, 'knockout', 2, 'd1-promotion')).toBe('次回合')
    expect(seasonCupRoundLabel(d1Promo, d1Promo.rounds[0])).toBe('首回合')
    expect(seasonCupRoundLabel(d1Promo, d1Promo.rounds[1])).toBe('次回合')

    // 用胜者 d1SouthSecond 作为代表队执行换季，验证 player 双向映射与升冠联结果无泄露
    const repGame = createWorldGameFromWorld(world, d1SouthSecond, 601, world.seasonStartedAt, [], [])
    repGame.world = worldForClub(world, d1SouthSecond)
    repGame.season = repGame.world.divisions.find((d) => d.clubIds?.includes('player'))!
    expect(repGame.world.promotionPlayoff?.d1Playoff?.winnerId).toBe('player')
    expect(applyCupCeilingReward(repGame, 'd1-promotion')).toBe(0)
    expect(seasonCupChampions(repGame, 'd1-promotion', d1SouthSecond)).toEqual([])

    const rolled = advanceWorldSeason(repGame, endAt + 1000, new Set(), false)
    expect(rolled.ok).toBe(true)
    const nextWorld = ownerlessWorldFromClub(repGame.world!, d1SouthSecond)
    expect(nextWorld.clubs.find((c) => c.id === d1SouthSecond)?.tier).toBe('champions')
    expect(nextWorld.clubs.find((c) => c.id === d1NorthSecond)?.tier).toBe('division1')
    expect(nextWorld.lastPromotionPlayoff?.d1Playoff?.winnerId).toBe(d1SouthSecond)
    expect(nextWorld.lastPromotionPlayoff?.d1Playoff?.teams).toEqual([d1SouthSecond, d1NorthSecond])
  })

  it('单机离线模式：ensurePromotionPlayoff 模拟双回合主客场附加赛并决定精英第 2 名升级归属', () => {
    const world = createDualD1World(602)
    finishAllDivisions(world, { 'd1-north': 90, 'd1-south': 40 })
    const d1NorthSecond = world.divisions.find((d) => d.divisionId === 'd1-north')!.table[1].teamId
    const d1SouthSecond = world.divisions.find((d) => d.divisionId === 'd1-south')!.table[1].teamId

    const game = createWorldGameFromWorld(world, d1SouthSecond, 602, world.seasonStartedAt, [], [])
    game.world = worldForClub(world, d1SouthSecond)
    game.season = game.world.divisions.find((d) => d.clubIds?.includes('player'))!
    game.aiTeams = Object.values(buildOwnerlessTeams(world, 602)).filter((t) => t.id !== d1SouthSecond)

    const playoff = ensurePromotionPlayoff(game)!
    expect(playoff.d1Playoff).toBeTruthy()
    expect(playoff.d1Playoff!.finished).toBe(true)
    expect(playoff.d1Playoff!.matches).toHaveLength(2)
    expect(playoff.d1Playoff!.matches[0].stage).toBe('d1-leg1')
    expect(playoff.d1Playoff!.matches[1].stage).toBe('d1-leg2')
    // 首回合允许平局（无 shootout）且主客对调
    expect(playoff.d1Playoff!.matches[0].shootout).toBeUndefined()
    expect(playoff.d1Playoff!.matches[0].homeId).toBe('player')
    expect(playoff.d1Playoff!.matches[0].awayId).toBe(d1NorthSecond)
    expect(playoff.d1Playoff!.matches[1].homeId).toBe(d1NorthSecond)
    expect(playoff.d1Playoff!.matches[1].awayId).toBe('player')

    const expectedWinner = playoff.d1Playoff!.winnerId === 'player' ? d1SouthSecond : d1NorthSecond
    const expectedLoser = expectedWinner === d1SouthSecond ? d1NorthSecond : d1SouthSecond
    const rolled = advanceWorldSeason(game, seasonEndAt(world.seasonStartedAt) + 1000, new Set(), false)
    expect(rolled.ok).toBe(true)
    const nextWorld = ownerlessWorldFromClub(game.world!, d1SouthSecond)
    expect(nextWorld.clubs.find((c) => c.id === expectedWinner)?.tier).toBe('champions')
    expect(nextWorld.clubs.find((c) => c.id === expectedLoser)?.tier).toBe('division1')
  })

  it('董事会休赛期预览支持双区精英第 2 名在附加赛期间为「升冠联 / 留精英」分别预选目标，完赛后立即锁定级别', () => {
    const world = createDualD1World(603)
    finishAllDivisions(world, { 'd1-north': 80, 'd1-south': 50 })
    const d1SouthSecond = world.divisions.find((d) => d.divisionId === 'd1-south')!.table[1].teamId
    const d1NorthSecond = world.divisions.find((d) => d.divisionId === 'd1-north')!.table[1].teamId

    const game = createWorldGameFromWorld(world, d1SouthSecond, 603, world.seasonStartedAt, [], [])
    game.world = worldForClub(world, d1SouthSecond)
    game.season = game.world.divisions.find((d) => d.clubIds?.includes('player'))!
    game.season.playerFinish = 2
    game.world.seasonCupMode = 1
    game.world.seasonCups = {
      version: 1,
      seasonIndex: game.season.index,
      qualificationRound: 38,
      createdAt: Date.now(),
      delayedLeagueRounds: [],
      cups: [{
        id: 'd1-promotion',
        name: '精英升级附加赛',
        entrants: [d1SouthSecond, d1NorthSecond],
        dates: [Date.now() + 3600_000, Date.now() + 11 * 3600_000],
        rounds: [{
          round: 1,
          kickoffAt: Date.now() + 3600_000,
          stage: 'knockout',
          leg: 1,
          byes: [],
          fixtures: [{
            id: 'leg1',
            cupId: 'd1-promotion',
            round: 1,
            stage: 'knockout',
            leg: 1,
            homeId: d1SouthSecond,
            awayId: d1NorthSecond,
            kickoffAt: Date.now() + 3600_000,
            played: false,
          }],
        }],
        promotedIds: [],
      }],
    }

    // 附加赛进行中：级别未确认，生成冠军联赛与精英联赛两套方案且可分别预选
    expect(projectNextSeasonTier(game, d1SouthSecond)).toEqual({ tier: 'division1', confirmed: false })
    expect(refreshOffseasonBoardPreview(game, d1SouthSecond)).toBe(true)
    expect(game.board?.offseasonPreview?.confirmed).toBe(false)
    expect(game.board?.offseasonPreview?.projectedTier).toBe('division1')
    expect(game.board?.offseasonPreview?.promotionOptions?.length).toBeGreaterThan(0)
    expect(chooseBoardAmbition(game, 'safe', { scope: 'offseason', tier: 'champions', clubId: d1SouthSecond }).ok).toBe(true)
    expect(chooseBoardAmbition(game, 'ambitious', { scope: 'offseason', tier: 'division1', clubId: d1SouthSecond }).ok).toBe(true)
    expect(game.board?.pendingChoicesByTier?.champions).toBe('safe')
    expect(game.board?.pendingChoicesByTier?.division1).toBe('ambitious')

    // 附加赛胜出后：立即锁定升入 champions
    const d1Cup = game.world.seasonCups.cups[0]
    d1Cup.championId = d1SouthSecond
    d1Cup.promotedIds = [d1SouthSecond]
    expect(projectNextSeasonTier(game, d1SouthSecond)).toEqual({ tier: 'champions', confirmed: true })
  })

  it('赛季页、世界页和杯赛页均准确展示主客场两回合附加赛规则与对阵，不再出现旧版比积分文案', () => {
    const prev = uiGame
    try {
      const world = createDualD1World(604)
      world.seasonCupMode = 1
      const d1SouthSecond = world.divisions.find((d) => d.divisionId === 'd1-south')!.table[1]?.teamId
        ?? world.divisions.find((d) => d.divisionId === 'd1-south')!.clubIds![1]
      const g = createWorldGameFromWorld(world, d1SouthSecond, 604, world.seasonStartedAt, [], [])
      g.world = worldForClub(world, d1SouthSecond)
      g.world.seasonCupMode = 1
      g.season = g.world.divisions.find((d) => d.clubIds?.includes('player'))!
      setGame(g)

      const postStart = postseasonStartAt(world.seasonStartedAt, world.clockShift)
      const leg1Time = kickoffTimeLabel(postStart + 4 * 3600_000)
      const leg2Time = kickoffTimeLabel(postStart + 12 * 3600_000)

      const seasonHtml = renderSeason()
      expect(seasonHtml).toContain('主客场两回合附加赛')
      expect(seasonHtml).toContain('第 38 轮开球后第 8 小时踢首回合、第 16 小时（换季前 4 小时）踢次回合')
      expect(seasonHtml).toContain(leg1Time)
      expect(seasonHtml).toContain(leg2Time)
      expect(seasonHtml).not.toContain('择优取 1 队')
      expect(seasonHtml).not.toContain('两区第 2 名比较成绩')

      const worldHtml = renderWorld()
      expect(worldHtml).toContain('主客场两回合附加赛')
      expect(worldHtml).toContain(leg1Time)
      expect(worldHtml).toContain(leg2Time)
      expect(worldHtml).toContain('data-cup="d1-promotion"')
      expect(worldHtml).not.toContain('择优取 1 队')

      const previewHtml = renderSeasonCups(g, 'd1-promotion')
      expect(previewHtml).toContain('精英升级附加赛')
      expect(previewHtml).toContain('主客场两回合')
      expect(previewHtml).toContain(`首回合：<b>${leg1Time}</b>`)
      expect(previewHtml).toContain(`次回合：<b>${leg2Time}</b>`)
      expect(previewHtml).toContain('每场赛前 30 分钟锁阵')
      expect(previewHtml).not.toContain('历届冠军')
    } finally {
      setGame(prev)
    }
  })
})
