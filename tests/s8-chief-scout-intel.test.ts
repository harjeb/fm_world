import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildChiefScoutIntel,
  CHIEF_SCOUT_MIN_OBSERVATION_MINUTES,
  evaluateChiefScoutBriefing,
  isDirectorMarketRecommended,
} from '../src/game/chief-scout-intel.ts'
import type { StaffStars } from '../src/game/club-staff.ts'
import type { TalentAssignment } from '../src/game/talent-rules.ts'
import type { TalentLedger } from '../src/game/talents.ts'
import { createRandomPlayer } from '../src/game/data/random-players.ts'
import type { GameState, Player } from '../src/game/types.ts'
import { createInitialGame } from '../src/game/state.ts'
import { buildOwnerlessTeams, createOwnerlessWorld } from '../src/game/world.ts'
import { seedAIClubs } from '../src/game/ai-club.ts'
import { agentView, applyAgentAction } from '../server/agent.ts'
import { preserveTalents } from '../server/talent-authority.ts'
import { createAppServer } from '../server/app.ts'
import { renderChiefScoutBriefing, renderDirectorMarketWatchLine } from '../src/ui/talent-view.ts'

function makeYoungProspect(seed: number, id: string, age = 18): Player {
  const p = createRandomPlayer({ seed, position: 'ST', detailedPosition: 'CF', tier: 2, targetBaseCa: 210 })
  p.id = id
  p.name = `新秀${id}`
  p.enName = `Prospect ${id}`
  p.age = age
  return p
}

function makeAssignment(playerId: string, cumulativeMinutes: number): TalentAssignment {
  return {
    version: 1,
    playerId,
    ageAtAssignment: 17,
    group: 'forward',
    cumulativeMs: cumulativeMinutes * 60_000,
    seenMatchIds: [],
    grants: [],
    talents: [
      {
        id: 'tal-1',
        template: 'super_sub',
        name: '奇兵',
        tier: 0,
        startAge: 18,
        latestAge: 21,
        requiredMinutes: 900,
        requiredMs: 900 * 60_000,
        threshold: 4,
        reward: { main: { acceleration: 140 }, hidden: { offBall: 2, agility: 2 } },
        status: 'pending',
        streak: 0,
        lastTeamId: null,
        seasonIndex: 8,
        season: { goals: 2, assists: 1, subGoals: 2, chancesCreated: 5, cleanSheets: 0, claims: 0, full90GoodRatings: 0 },
      },
      {
        id: 'tal-2',
        template: 'natural_finisher',
        name: '天生射手',
        tier: 2,
        startAge: 20,
        latestAge: 24,
        requiredMinutes: 4500,
        requiredMs: 4500 * 60_000,
        threshold: 4,
        reward: { main: { shooting: 250 }, hidden: { offBall: 3 } },
        status: 'pending',
        streak: 0,
        lastTeamId: null,
        seasonIndex: 8,
        season: { goals: 2, assists: 1, subGoals: 2, chancesCreated: 5, cleanSheets: 0, claims: 0, full90GoodRatings: 0 },
      },
    ],
  }
}

function equipChiefScout(game: GameState, stars: StaffStars, seasonIndex = 8): void {
  game.season.index = seasonIndex
  if (game.world) game.world.seasonIndex = seasonIndex
  game.staff = {
    market: [],
    marketSeason: seasonIndex,
    slots: {
      chief_scout: {
        id: `test-cs-${stars}`,
        name: '安德烈·莫雷蒂',
        role: 'chief_scout',
        stars,
        contractSeasons: 2,
        signingFee: 500_000,
        seasonSalary: 500_000,
        specialty: '高潜新星快速甄别',
        hiredSeason: seasonIndex,
        expiresSeason: seasonIndex + 1,
        paidThroughSeason: seasonIndex,
      },
    },
  }
}

describe('球探总监小妖潜能情报系统（方案 A + 方案 C 辅助）', () => {
  it('方案 A：270 分钟防秒验门槛 + 1★–5★ 阶梯解锁，且绝不泄露总条数与隐藏奖励数值', () => {
    const prospect = makeYoungProspect(8101, 'p-wonder', 18)
    const assignment = makeAssignment(prospect.id, 720)

    // 1. 公开正式赛未满 270 分钟：有/无天赋表现完全一致（observing），防秒签秒验
    const obsWithTalent = evaluateChiefScoutBriefing(5, prospect, CHIEF_SCOUT_MIN_OBSERVATION_MINUTES - 10, assignment)!
    const obsNoTalent = evaluateChiefScoutBriefing(5, prospect, CHIEF_SCOUT_MIN_OBSERVATION_MINUTES - 10, undefined)!
    expect(obsWithTalent.status).toBe('observing')
    expect(obsNoTalent.status).toBe('observing')
    expect(obsWithTalent.headline).toBe(obsNoTalent.headline)
    expect(obsWithTalent.directionLabel).toBeUndefined()
    expect(obsWithTalent.specificTask).toBeUndefined()

    // 2. 满 270 分钟但无未觉醒天赋 → clear
    const clear = evaluateChiefScoutBriefing(5, prospect, 360, undefined)!
    expect(clear.status).toBe('clear')
    expect(clear.directionLabel).toBeUndefined()

    // 3. 1★–2★：仅风向标（promising），无方向/窗口/课题
    const b2 = evaluateChiefScoutBriefing(2, prospect, 360, assignment)!
    expect(b2.status).toBe('promising')
    expect(b2.directionLabel).toBeUndefined()
    expect(b2.ageWindowText).toBeUndefined()
    expect(b2.specificTask).toBeUndefined()

    // 4. 3★：解锁突破方向，不含窗口与精确课题
    const b3 = evaluateChiefScoutBriefing(3, prospect, 360, assignment)!
    expect(b3.directionLabel).toBe('替补奇兵')
    expect(b3.directionHint).toContain('替补')
    expect(b3.ageWindowText).toBeUndefined()
    expect(b3.specificTask).toBeUndefined()

    // 5. 4★：解锁年龄窗口与历练节奏档位，不含精确课题与精确分钟
    const b4 = evaluateChiefScoutBriefing(4, prospect, 360, assignment)!
    expect(b4.ageWindowStatus).toBe('open')
    expect(b4.ageWindowText).toContain('21 岁')
    expect(b4.minutesBand).toBe('near') // 720 / 900 = 80%
    expect(b4.minutesBandLabel).toBe('临近达标')
    expect(b4.specificTask).toBeUndefined()
    expect(b4.minutesProgress).toBeUndefined()

    // 6. 5★：解锁具体突破课题与进度，仍绝不泄露第二条天赋或奖励数值
    const b5 = evaluateChiefScoutBriefing(5, prospect, 360, assignment)!
    expect(b5.specificTask).toContain('替补登场累计打入 4 球')
    expect(b5.taskProgress).toContain('2 / 4')
    expect(b5.minutesProgress).toEqual({ current: 720, required: 900, met: false })
    const rawJson = JSON.stringify(b5)
    expect(rawJson).not.toContain('天生射手')
    expect(rawJson).not.toContain('140')
    expect(rawJson).not.toContain('offBall')

    // 7. 超龄或预设球星不产生简报
    const oldPlayer = { ...prospect, age: 26 }
    const starPlayer = { ...prospect, starKey: 'messi' }
    expect(evaluateChiefScoutBriefing(5, oldPlayer, 900, assignment)).toBeNull()
    expect(evaluateChiefScoutBriefing(5, starPlayer, 900, assignment)).toBeNull()

    // 8. UI 渲染片段包含星级与具体课题
    const html = renderChiefScoutBriefing(b5)
    expect(html).toContain('球探总监潜能评估')
    expect(html).toContain('替补奇兵')
    expect(html).toContain('720 / 900 分钟')
    expect(renderDirectorMarketWatchLine(true, 5)).toContain('球探总监私推（5★）')
  })

  it('方案 C 辅助：3★+ 自由市场总监私推确定性派生、高星信噪比递增且保留盲盒悬念', () => {
    const truePool: Player[] = []
    const falsePool: Player[] = []
    const ledger: TalentLedger = { version: 1, season: 8, clubs: 40, generated: 0, academyWindow: 0, entries: {} }
    for (let i = 0; i < 250; i += 1) {
      const tp = makeYoungProspect(10_000 + i, `tp-${i}`, 17)
      truePool.push(tp)
      ledger.entries[tp.id] = { source: 'market', count: 1, assignment: makeAssignment(tp.id, 0) }
      falsePool.push(makeYoungProspect(20_000 + i, `fp-${i}`, 17))
    }

    // 1★–2★ 不触发私推
    expect(truePool.some((p) => isDirectorMarketRecommended(2, p, ledger, 'acct-a:1'))).toBe(false)

    // 确定性：同 salt 两次判定完全一致；不同 salt 结果不同
    const setA1 = truePool.filter((p) => isDirectorMarketRecommended(5, p, ledger, 'acct-a:1')).map((p) => p.id)
    const setA2 = truePool.filter((p) => isDirectorMarketRecommended(5, p, ledger, 'acct-a:1')).map((p) => p.id)
    const setB = truePool.filter((p) => isDirectorMarketRecommended(5, p, ledger, 'acct-b:1')).map((p) => p.id)
    expect(setA1).toEqual(setA2)
    expect(setA1).not.toEqual(setB)

    // 统计真阳性递增、假阳性递减，且均保留不确定性（非 100% / 非 0%）
    const rateOf = (stars: 3 | 4 | 5, pool: Player[]) =>
      pool.filter((p) => isDirectorMarketRecommended(stars, p, ledger, 'acct-stat:8')).length / pool.length
    const tp3 = rateOf(3, truePool), tp4 = rateOf(4, truePool), tp5 = rateOf(5, truePool)
    const fp3 = rateOf(3, falsePool), fp4 = rateOf(4, falsePool), fp5 = rateOf(5, falsePool)
    expect(tp5).toBeGreaterThan(tp4)
    expect(tp4).toBeGreaterThan(tp3)
    expect(tp5).toBeLessThan(0.95)
    expect(fp3).toBeGreaterThan(fp5)
    expect(fp5).toBeGreaterThan(0.01)
  })

  it('防作弊剥离 + 单机 Agent API + 联机 HTTP 权威投影全链路一致', async () => {
    // 1. 单机 Agent API 同步暴露 chiefScoutBriefing 与 directorWatch，且 preserveTalents 剥离客户端伪造
    const localGame = createInitialGame(8103)
    equipChiefScout(localGame, 5, 8)
    const wonder = makeYoungProspect(8103, 'local-w1', 18)
    localGame.roster[1] = wonder
    localGame.localTalents = {
      version: 1, season: 8, clubs: 20, generated: 1, academyWindow: 0,
      entries: { [wonder.id]: { source: 'market', count: 2, assignment: makeAssignment(wonder.id, 600) } },
    }
    // 注入 4 场各 90 分钟的正式联赛记录（360 分钟 >= 270）
    localGame.matchHistory = Array.from({ length: 4 }, (_, idx) => ({
      id: `m-${idx}`,
      round: idx + 1,
      seasonIndex: 8,
      isLeague: true,
      homeId: 'player',
      awayId: 'ai_01',
      homeName: localGame.clubName,
      awayName: '测试对手',
      score: { home: 2, away: 1 },
      createdAt: 1_800_000_000_000 + idx * 1000,
      playerStats: [{
        playerId: `home:${wonder.id}`,
        sourceId: wonder.id,
        side: 'home' as const,
        name: wonder.name,
        position: 'ST' as const,
        minutes: 90,
        goals: 1, assists: 0, shots: 3, passes: 20, passesCompleted: 18, tackles: 1, interceptions: 0, dribbles: 2, dribblesCompleted: 1, distance: 9000,
      }],
      log: [],
    })) as GameState['matchHistory']

    const view = agentView(localGame, 1_800_000_010_000)
    expect(view.staff.activeBonuses.chiefScoutStars).toBe(5)
    const rosterRow = view.roster.find((p) => p.id === wonder.id) as { chiefScoutBriefing?: { status: string; directionLabel?: string; specificTask?: string } }
    expect(rosterRow.chiefScoutBriefing?.status).toBe('promising')
    expect(rosterRow.chiefScoutBriefing?.directionLabel).toBe('替补奇兵')
    expect(rosterRow.chiefScoutBriefing?.specificTask).toContain('替补登场')

    const detail = applyAgentAction(localGame, { action: 'get_player', playerId: wonder.id }, 1_800_000_010_000)
    expect(detail.ok).toBe(true)
    expect((detail.result as { chiefScoutBriefing?: { status: string } }).chiefScoutBriefing?.status).toBe('promising')

    // preserveTalents 必须剥离客户端提交的 chiefScoutIntel
    const incoming = structuredClone(localGame)
    incoming.chiefScoutIntel = buildChiefScoutIntel(localGame)
    preserveTalents(localGame, incoming)
    expect(incoming.chiefScoutIntel).toBeUndefined()
    expect(incoming.localTalents).toBeUndefined()

    // 2. 联机服务器权威投影：/api/state 与 /api/agent/state 下发 chiefScoutIntel 且不泄露 localTalents
    const seed = 9288
    const startedAt = Date.UTC(2026, 11, 1, 2)
    const now = startedAt + 60_000
    const dir = mkdtempSync(join(tmpdir(), 'fm-s8-cs-'))
    const { world, freeStars, reserveStars } = createOwnerlessWorld(seed, startedAt)
    world.seasonIndex = 8
    for (const div of world.divisions) div.index = 8
    const teams = buildOwnerlessTeams(world, seed)
    const aiClubs = seedAIClubs(world, seed)
    writeFileSync(join(dir, 'world.json'), JSON.stringify({
      seed, startedAt, owners: {}, world, freeStars, reserveStars, teams, aiClubs,
      aiRound: 38, aiRolloverRecoveryVersion: 2,
    }))

    const app = createAppServer({ dataDir: dir, now: () => now, tickMs: 0 })
    try {
      await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
      const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`

      const reg = await fetch(`${base}/api/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 's8scout', password: randomUUID().slice(0, 16) }),
      })
      expect(reg.status).toBe(201)
      const { token } = await reg.json() as { token: string }

      const agentTokRes = await fetch(`${base}/api/agent/token`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: '{}',
      })
      expect(agentTokRes.status).toBe(200)
      const { token: agentToken } = await agentTokRes.json() as { token: string }

      // 雇佣一名球探总监（选候选池中价格最低的 chief_scout）
      const st0 = await fetch(`${base}/api/agent/state`, { headers: { authorization: `Bearer ${agentToken}` } })
      const d0 = await st0.json() as { game: ReturnType<typeof agentView> }
      const csCands = d0.game.staff.market.filter((c) => c.role === 'chief_scout').sort((a, b) => a.totalUpfrontCost - b.totalUpfrontCost)
      expect(csCands.length).toBeGreaterThan(0)
      if (d0.game.economy.balance >= csCands[0].totalUpfrontCost) {
        const hireRes = await fetch(`${base}/api/agent/action`, {
          method: 'POST',
          headers: { authorization: `Bearer ${agentToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'club_staff_action', staffAction: 'hire', candidateId: csCands[0].id }),
        })
        expect(hireRes.status).toBe(200)
        const stateRes = await fetch(`${base}/api/state`, { headers: { authorization: `Bearer ${token}` } })
        expect(stateRes.status).toBe(200)
        const clientPayload = await stateRes.json() as { game: GameState }
        expect(clientPayload.game.localTalents).toBeUndefined()
        expect(clientPayload.game.chiefScoutIntel?.stars).toBe(csCands[0].stars)
      }
    } finally {
      await app.close()
      rmSync(dir, { recursive: true, force: true })
    }
  }, 30_000)
})
