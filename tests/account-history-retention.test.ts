import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { ACCOUNT_DB_FILE, AccountStore, type Account } from '../server/account-store.ts'
import {
  CHALLENGE_HISTORY_MAX_RECORDS,
  MATCH_HISTORY_MAX_RECORDS,
  extractAccountColdData,
  hydrateMatchRecord,
} from '../server/account-parts.ts'
import { createAppServer } from '../server/app.ts'
import { ensureAchievements } from '../src/game/achievements.ts'
import { careerStats, seasonStats } from '../src/game/player-stats.ts'
import { aggregatePerformance } from '../src/game/player-performance.ts'
import { hasColdStats } from '../server/history-player-stats.ts'
import { createInitialGame } from '../src/game/state.ts'
import type { GameState, MatchRecord, PlayerMatchStats } from '../src/game/types.ts'
import { buildOwnerlessTeams, createOwnerlessWorld } from '../src/game/world.ts'

const dirs: string[] = []
const stores: AccountStore[] = []

function makeDir(prefix = 'fm-retention-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

function makeTeamStats(goals: number) {
  return {
    possession: 50,
    passes: 400,
    passesCompleted: 340,
    shots: 10,
    shotsOnTarget: Math.max(goals, 4),
    goals,
    interceptions: 10,
    tackles: 12,
    fouls: 8,
    corners: 4,
    xg: 1.5,
    distance: 105000,
    yellowCards: 1,
    redCards: 0,
  }
}

function makePlayerStats(homeIds: string[], awayIds: string[], homeGoals = 2, awayGoals = 1): PlayerMatchStats[] {
  const mk = (playerId: string, side: 'home' | 'away', goals: number, rating: number): PlayerMatchStats => ({
    playerId: `${side}:${playerId}`,
    sourceId: playerId,
    name: `球员_${playerId}`,
    side,
    minutes: 90,
    goals,
    assists: goals > 0 ? 1 : 0,
    shots: goals + 1,
    shotsOnTarget: goals + 1,
    passes: 30,
    passesCompleted: 25,
    tackles: 2,
    interceptions: 1,
    saves: 0,
    xg: 0.4,
    xa: 0.2,
    distance: 10200,
    staminaLeft: 76,
    touches: 42,
    onMinute: 0,
    offMinute: 90,
    rating,
  })
  return [
    ...homeIds.map((id, idx) => mk(id, 'home', idx === 0 ? homeGoals : 0, idx === 0 ? 9.1 : 7.2)),
    ...awayIds.map((id, idx) => mk(id, 'away', idx === 0 ? awayGoals : 0, 6.8)),
  ]
}

function makeRecord(opts: {
  id: string
  seasonIndex: number
  createdAt: number
  isLeague?: boolean
  mode?: MatchRecord['mode']
  cupId?: string
  homeId?: string
  awayId?: string
  homeGoals?: number
  awayGoals?: number
  ownPlayerIds?: string[]
  lineup?: GameState['lineup']
}): MatchRecord {
  const homeGoals = opts.homeGoals ?? 2
  const awayGoals = opts.awayGoals ?? 1
  const ownIds = opts.ownPlayerIds ?? ['p1', 'p2', 'p3']
  const oppIds = ['opp1', 'opp2', 'opp3']
  const homeId = opts.homeId ?? 'player'
  const awayId = opts.awayId ?? 'ai_01'
  const homeIsOwn = homeId === 'player'
  return {
    id: opts.id,
    seed: 101,
    createdAt: opts.createdAt,
    seasonIndex: opts.seasonIndex,
    durationSeconds: 90,
    isLeague: opts.isLeague ?? true,
    ...(opts.mode ? { mode: opts.mode } : {}),
    ...(opts.cupId ? { cupId: opts.cupId } : {}),
    round: 1,
    homeId,
    awayId,
    opponentId: homeIsOwn ? awayId : homeId,
    homeName: homeIsOwn ? '玩家FC' : '对手FC',
    awayName: homeIsOwn ? '对手FC' : '玩家FC',
    score: { home: homeGoals, away: awayGoals },
    result: homeGoals > awayGoals ? (homeIsOwn ? 'win' : 'loss') : homeGoals === awayGoals ? 'draw' : (homeIsOwn ? 'loss' : 'win'),
    stats: { home: makeTeamStats(homeGoals), away: makeTeamStats(awayGoals) },
    playerStats: makePlayerStats(homeIsOwn ? ownIds : oppIds, homeIsOwn ? oppIds : ownIds, homeGoals, awayGoals),
    commentary: [{ seq: 1, clock: 720, half: 1, type: 'goal', team: 'home', text: `解说 ${opts.id}`, score: { home: 1, away: 0 } }],
    keyEvents: [{ seq: 1, clock: 720, half: 1, type: 'goal', team: 'home', text: `进球 ${opts.id}` }],
    skillStats: [],
    failureStats: [],
    goalDetails: [],
    instructions: [],
    lineup: opts.lineup ?? ({ formationId: '4-3-3', starters: [], bench: [], tactics: {} } as unknown as GameState['lineup']),
  }
}

afterEach(() => {
  for (const store of stores.splice(0)) store.close()
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('战报保留上限、playerStats 冷存储拆分与离线零写入', () => {
  it('按本季+上季及场次上限裁减战报，锁定成就最高纪录，并清理 SQLite 孤儿明细', async () => {
    const dir = makeDir()
    const baseGame = createInitialGame(1234, '测试俱乐部')
    baseGame.shared = true
    baseGame.season.index = 4
    baseGame.world = {
      ...(baseGame.world ?? {} as NonNullable<GameState['world']>),
      seasonIndex: 4,
      playerDivisionId: baseGame.season.divisionId ?? 'd1',
      clubs: [{ id: 'player', name: '测试俱乐部', squadKey: 'club_test', tier: 'champions', starPlayerIds: [] }],
      divisions: [baseGame.season],
      starAges: {},
      history: [],
    } as unknown as NonNullable<GameState['world']>
    ensureAchievements(baseGame, 1000)

    const ownIds = baseGame.roster.slice(0, 3).map((p) => p.id)

    // 构造跨 4 个赛季的联赛战报（S1 10场含大胜成就，S2 10场，S3 35场，S4 38场 -> 共 93 场）
    const matchHistory: MatchRecord[] = []
    let ts = 1_000_000
    for (let i = 0; i < 10; i++) {
      matchHistory.push(makeRecord({
        id: `m-s1-${i}`,
        seasonIndex: 1,
        createdAt: ts++,
        isLeague: true,
        homeGoals: i === 0 ? 10 : 2,
        awayGoals: 0,
        ownPlayerIds: ownIds,
      }))
    }
    for (let i = 0; i < 10; i++) {
      matchHistory.push(makeRecord({ id: `m-s2-${i}`, seasonIndex: 2, createdAt: ts++, isLeague: true, ownPlayerIds: ownIds }))
    }
    for (let i = 0; i < 35; i++) {
      matchHistory.push(makeRecord({ id: `m-s3-${i}`, seasonIndex: 3, createdAt: ts++, isLeague: true, ownPlayerIds: ownIds }))
    }
    for (let i = 0; i < 38; i++) {
      matchHistory.push(makeRecord({ id: `m-s4-${i}`, seasonIndex: 4, createdAt: ts++, isLeague: true, ownPlayerIds: ownIds }))
    }

    // 构造跨 4 个赛季的挑战/杯赛战报（S1 5场、S2 5场、S3 友谊赛 15场、S4 正式赛季杯 10场、S4 友谊赛 35场 -> 共 70 场）
    const challengeHistory: MatchRecord[] = []
    for (let i = 0; i < 5; i++) {
      challengeHistory.push(makeRecord({ id: `c-s1-${i}`, seasonIndex: 1, createdAt: ts++, isLeague: false, mode: 'friendly', ownPlayerIds: ownIds }))
    }
    for (let i = 0; i < 5; i++) {
      challengeHistory.push(makeRecord({ id: `c-s2-${i}`, seasonIndex: 2, createdAt: ts++, isLeague: false, mode: 'friendly', ownPlayerIds: ownIds }))
    }
    for (let i = 0; i < 15; i++) {
      challengeHistory.push(makeRecord({ id: `c-s3-${i}`, seasonIndex: 3, createdAt: ts++, isLeague: false, mode: 'friendly', ownPlayerIds: ownIds }))
    }
    for (let i = 0; i < 10; i++) {
      challengeHistory.push(makeRecord({
        id: `c-s4-cup-${i}`,
        seasonIndex: 4,
        createdAt: ts++,
        isLeague: false,
        mode: 'cup',
        cupId: 'season-cup-4',
        ownPlayerIds: ownIds,
      }))
    }
    for (let i = 0; i < 35; i++) {
      challengeHistory.push(makeRecord({ id: `c-s4-fr-${i}`, seasonIndex: 4, createdAt: ts++, isLeague: false, mode: 'friendly', ownPlayerIds: ownIds }))
    }

    baseGame.matchHistory = matchHistory
    baseGame.challengeHistory = challengeHistory

    // 先算出本赛季官方球员统计，验证剥离对手 playerStats 和非正式挑战后完全一致
    const beforeS4Stats = ownIds.map((id) => seasonStats(baseGame, id))

    const store = new AccountStore(dir, 1000)
    stores.push(store)
    const acc: Account = {
      id: 'coach_retention',
      username: 'coach_retention',
      salt: 's',
      passwordHash: 'h',
      game: baseGame,
      revision: 1,
      createdAt: 1000,
      updatedAt: 1000,
    }
    store.save(acc)

    // 1. 保留上限与赛季规则
    expect(acc.game.matchHistory).toHaveLength(MATCH_HISTORY_MAX_RECORDS)
    expect(acc.game.matchHistory.every((r) => (r.seasonIndex ?? 1) >= 3)).toBe(true)
    expect(acc.game.matchHistory.filter((r) => r.seasonIndex === 4)).toHaveLength(38)
    expect(acc.game.matchHistory.filter((r) => r.seasonIndex === 3)).toHaveLength(22)

    expect(acc.game.challengeHistory).toHaveLength(CHALLENGE_HISTORY_MAX_RECORDS)
    expect(acc.game.challengeHistory.every((r) => (r.seasonIndex ?? 1) >= 3)).toBe(true)
    // 本赛季 10 场正式赛季杯赛必须 100% 优先保留
    expect(acc.game.challengeHistory.filter((r) => r.cupId === 'season-cup-4')).toHaveLength(10)

    // 2. 成就最高纪录在裁减前已被锁定（S1 的 10-0 净胜 10 球纪录未丢）
    expect(acc.game.achievements?.bestProgress?.['feat_margin_8'] ?? 0).toBeGreaterThanOrEqual(10)
    expect(acc.game.achievements?.unlocked?.['feat_margin_8']).toBeDefined()

    // 3. 内存精简：正式赛只留本方 3 名球员统计，非正式友谊赛 playerStats 清空
    const retainedLeague = acc.game.matchHistory[0]
    expect(retainedLeague.detailDeferred).toBe(true)
    expect(retainedLeague.playerStats).toHaveLength(ownIds.length)
    expect(retainedLeague.playerStats.every((ps) => ps.side === 'home')).toBe(true)
    const retainedFriendly = acc.game.challengeHistory.find((r) => r.mode === 'friendly')!
    expect(retainedFriendly.detailDeferred).toBe(true)
    expect(retainedFriendly.playerStats).toEqual([])

    // 4. 官方本赛季统计完全不受精简影响
    const afterS4Stats = ownIds.map((id) => seasonStats(acc.game, id))
    expect(afterS4Stats).toEqual(beforeS4Stats)
    const starCareer = careerStats(acc.game, ownIds[0])
    expect(starCareer.apps).toBe(MATCH_HISTORY_MAX_RECORDS + 10)
    expect(starCareer.goals).toBe((MATCH_HISTORY_MAX_RECORDS + 10) * 2)

    // 5. 冷存储回填可完整恢复双方 6 人 playerStats 与解说
    const hydratedLeague = hydrateMatchRecord(retainedLeague, store.getMatchDetail(acc.id, retainedLeague.id))
    expect(hydratedLeague.detailDeferred).toBeUndefined()
    expect(hydratedLeague.playerStats).toHaveLength(6)
    expect(hydratedLeague.commentary?.[0]?.text).toContain(retainedLeague.id)

    const hydratedFriendly = hydrateMatchRecord(retainedFriendly, store.getMatchDetail(acc.id, retainedFriendly.id))
    expect(hydratedFriendly.playerStats).toHaveLength(6)

    // 6. 被裁减的 S1 战报立刻不可读，落盘后 SQLite 中也不含任何被裁减行
    expect(store.getMatchDetail(acc.id, 'm-s1-0')).toBeNull()
    const beforePerformance = aggregatePerformance(acc.game, ownIds[0], 'career', 'all')
    await store.flush()
    expect(hasColdStats(retainedLeague)).toBe(true)
    store.close()

    const db = new DatabaseSync(path.join(dir, ACCOUNT_DB_FILE))
    const detailCount = (db.prepare('SELECT count(*) AS n FROM match_record_details WHERE account_id = ?').get(acc.id) as { n: number }).n
    expect(detailCount).toBe(MATCH_HISTORY_MAX_RECORDS + CHALLENGE_HISTORY_MAX_RECORDS)
    const oldRow = db.prepare('SELECT 1 FROM match_record_details WHERE account_id = ? AND match_id = ?').get(acc.id, 'm-s1-0')
    expect(oldRow).toBeUndefined()

    // 7. 模拟老版本存档升级：强行塞回一条孤儿明细行，并把一条已 detailDeferred 战报还原成带全量 6 人 playerStats 的旧格式
    db.prepare('INSERT INTO match_record_details (account_id, match_id, detail_json) VALUES (?, ?, ?)').run(acc.id, 'orphan-legacy-999', '{"commentary":[]}')
    const savedRow = db.prepare('SELECT game_json FROM accounts WHERE id = ?').get(acc.id) as { game_json: string }
    const savedGame = JSON.parse(savedRow.game_json) as GameState
    expect(savedGame.matchHistory.every(r => r.playerStats.length === 0)).toBe(true)
    const statsRef = db.prepare("SELECT hash FROM account_game_refs WHERE account_id=? AND slot='stats/matchHistory/0'").get(acc.id)!
    const statsPart = db.prepare('SELECT json FROM account_game_parts WHERE hash=?').get(statsRef.hash)!
    expect(JSON.parse(String(statsPart.json))).toHaveLength(ownIds.length)
    const legacyFriendly = savedGame.challengeHistory.find((r) => r.mode === 'friendly')!
    legacyFriendly.playerStats = makePlayerStats(ownIds, ['opp1', 'opp2', 'opp3'], 2, 1)
    db.prepare('UPDATE accounts SET game_json = ? WHERE id = ?').run(JSON.stringify(savedGame), acc.id)
    // 同步模拟旧冷表没有 playerStats 字段的情况
    const oldDetail = JSON.parse(
      (db.prepare('SELECT detail_json FROM match_record_details WHERE account_id = ? AND match_id = ?').get(acc.id, legacyFriendly.id) as { detail_json: string }).detail_json,
    ) as Record<string, unknown>
    delete oldDetail.playerStats
    db.prepare('UPDATE match_record_details SET detail_json = ? WHERE account_id = ? AND match_id = ?')
      .run(JSON.stringify(oldDetail), acc.id, legacyFriendly.id)
    db.close()

    // 重启 AccountStore：自动合并旧 detailDeferred 战报的 playerStats 到冷表并清理孤儿行
    const reloaded = new AccountStore(dir, 1000)
    stores.push(reloaded)
    const reloadedAcc = reloaded.accounts.find((item) => item.id === acc.id)!
    expect(hasColdStats(reloadedAcc.game.matchHistory[0])).toBe(true)
    expect(ownIds.map(id => seasonStats(reloadedAcc.game, id))).toEqual(beforeS4Stats)
    expect(careerStats(reloadedAcc.game, ownIds[0])).toEqual(starCareer)
    expect(aggregatePerformance(reloadedAcc.game, ownIds[0], 'career', 'all')).toEqual(beforePerformance)
    const migratedFriendly = reloadedAcc.game.challengeHistory.find((r) => r.id === legacyFriendly.id)!
    expect(migratedFriendly.playerStats).toEqual([])
    const rehydratedFriendly = hydrateMatchRecord(migratedFriendly, reloaded.getMatchDetail(acc.id, legacyFriendly.id))
    expect(rehydratedFriendly.playerStats).toHaveLength(6)
    expect(rehydratedFriendly.commentary?.[0]?.text).toContain(legacyFriendly.id)
    expect(reloaded.getMatchDetail(acc.id, 'orphan-legacy-999')).toBeNull()
  })

  it('旧标签页上传已裁减的延迟战报不会触发 409 或复活旧记录，且后台空闲/精力/体能推进零 accounts 写入', async () => {
    const dir = makeDir('fm-idle-writes-')
    const seed = 7711
    const startedAt = Date.UTC(2026, 11, 1, 8)
    let clock = startedAt
    const { world, freeStars, reserveStars } = createOwnerlessWorld(seed, startedAt)
    world.seasonIndex = 3
    for (const division of world.divisions) division.index = 3
    fs.writeFileSync(path.join(dir, 'world.json'), JSON.stringify({
      seed,
      startedAt,
      owners: {},
      world,
      freeStars,
      reserveStars,
      teams: buildOwnerlessTeams(world, seed),
      aiRolloverRecoveryVersion: 2,
    }))

    const app = createAppServer({ dataDir: dir, now: () => clock, tickMs: 0, matchQueue: { intervalMs: 0 } })
    try {
      await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
      const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`

      const regA = await fetch(`${base}/api/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'coach_alpha', password: 'password123' }),
      }).then((r) => r.json() as Promise<{ token: string; user: { id: string }; game: GameState; revision: number }>)

      const regB = await fetch(`${base}/api/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'coach_beta', password: 'password123' }),
      }).then((r) => r.json() as Promise<{ token: string; user: { id: string }; game: GameState; revision: number }>)

      const authA = { Authorization: `Bearer ${regA.token}`, 'Content-Type': 'application/json' }
      const slimAuthA = { ...authA, 'X-FM-Slim': '1' }
      const authB = { Authorization: `Bearer ${regB.token}`, 'Content-Type': 'application/json' }

      // 先给 alpha 写入 45 场友谊赛（超过 40 场上限），再通过 PUT /api/game 验证自动裁减与按需回填
      const ownIds = regA.game.roster.slice(0, 3).map((p) => p.id)
      const manyFriendlies = Array.from({ length: 45 }, (_, idx) => makeRecord({
        id: `fr-alpha-${idx}`,
        seasonIndex: 3,
        createdAt: clock - (45 - idx) * 1000,
        isLeague: false,
        mode: 'friendly',
        ownPlayerIds: ownIds,
      }))
      const putMany = await fetch(`${base}/api/game`, {
        method: 'PUT',
        headers: authA,
        body: JSON.stringify({ game: { ...regA.game, challengeHistory: manyFriendlies }, baseRevision: regA.revision }),
      })
      expect(putMany.status).toBe(200)
      const putManyData = await putMany.json() as { revision: number }

      const slimSnap = await fetch(`${base}/api/game`, { headers: slimAuthA })
        .then((r) => r.json() as Promise<{ game: GameState; revision: number }>)
      expect(slimSnap.game.challengeHistory).toHaveLength(CHALLENGE_HISTORY_MAX_RECORDS)
      expect(slimSnap.game.challengeHistory.every((r) => r.playerStats.length === 0 && r.detailDeferred === true)).toBe(true)
      expect(slimSnap.game.challengeHistory.some((r) => r.id === 'fr-alpha-0')).toBe(false)

      // 兼容旧版非精简接口：GET /api/game（无 X-FM-Slim）仍能回填完整双方 playerStats
      const fullSnap = await fetch(`${base}/api/game`, { headers: authA })
        .then((r) => r.json() as Promise<{ game: GameState; revision: number }>)
      expect(fullSnap.game.challengeHistory).toHaveLength(CHALLENGE_HISTORY_MAX_RECORDS)
      expect(fullSnap.game.challengeHistory[0].playerStats).toHaveLength(6)
      expect(fullSnap.game.challengeHistory[0].detailDeferred).toBeUndefined()

      // 按需拉取单场详情应返回完整双方 playerStats
      const newestId = slimSnap.game.challengeHistory[0].id
      const detailRes = await fetch(`${base}/api/match/record?id=${encodeURIComponent(newestId)}`, { headers: authA })
        .then((r) => r.json() as Promise<{ record: MatchRecord }>)
      expect(detailRes.record.detailDeferred).toBeUndefined()
      expect(detailRes.record.playerStats).toHaveLength(6)

      // 模拟旧标签页：带着已裁减的 legend / legacy cup / friendly 延迟摘要 + 1 场新友谊赛提交 PUT /api/game
      const stalePrunedLegend = {
        ...makeRecord({ id: 'legend-pruned-old', seasonIndex: 1, createdAt: clock - 999_000, isLeague: false, mode: 'legend', ownPlayerIds: ownIds }),
        playerStats: [],
        detailDeferred: true as const,
      }
      const stalePrunedLegacyCup = {
        ...makeRecord({ id: 'legacy-cup-pruned-old', seasonIndex: 1, createdAt: clock - 998_000, isLeague: false, mode: 'cup', cupId: 'club-cup', ownPlayerIds: ownIds }),
        playerStats: [],
        detailDeferred: true as const,
      }
      const stalePrunedFriendly = {
        ...makeRecord({ id: 'fr-alpha-0', seasonIndex: 3, createdAt: clock - 45_000, isLeague: false, mode: 'friendly', ownPlayerIds: ownIds }),
        playerStats: [],
        detailDeferred: true as const,
      }
      const brandNewFriendly = makeRecord({
        id: 'fr-alpha-brand-new',
        seasonIndex: 3,
        createdAt: clock + 500,
        isLeague: false,
        mode: 'friendly',
        ownPlayerIds: ownIds,
      })

      const stalePut = await fetch(`${base}/api/game`, {
        method: 'PUT',
        headers: authA,
        body: JSON.stringify({
          game: {
            ...slimSnap.game,
            challengeHistory: [brandNewFriendly, ...slimSnap.game.challengeHistory, stalePrunedFriendly, stalePrunedLegend, stalePrunedLegacyCup],
          },
          baseRevision: putManyData.revision,
        }),
      })
      expect(stalePut.status).toBe(200)

      const afterStale = await fetch(`${base}/api/game`, { headers: slimAuthA })
        .then((r) => r.json() as Promise<{ game: GameState; revision: number }>)
      expect(afterStale.game.challengeHistory).toHaveLength(CHALLENGE_HISTORY_MAX_RECORDS)
      expect(afterStale.game.challengeHistory.some((r) => r.id === 'fr-alpha-brand-new')).toBe(true)
      expect(afterStale.game.challengeHistory.some((r) => r.id === 'fr-alpha-0')).toBe(false)
      expect(afterStale.game.challengeHistory.some((r) => r.id === 'legend-pruned-old')).toBe(false)
      expect(afterStale.game.challengeHistory.some((r) => r.id === 'legacy-cup-pruned-old')).toBe(false)

      // 让 alpha 开启一次培养（扣掉精力，后续随时间恢复），刷盘后安装 SQLite 写入审计触发器
      const trainee = afterStale.game.roster.find((p) => !p.positions.GK)!
      const trainRes = await fetch(`${base}/api/training/start`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({ playerId: trainee.id, bookKeys: [], points: 0 }),
      })
      expect(trainRes.status).toBe(200)
      const trainedData = await trainRes.json() as { game: GameState; revision: number }
      const energyAfterTrain = trainedData.game.roster.find((p) => p.id === trainee.id)!.energy!
      expect(energyAfterTrain).toBeLessThan(100)

      await app.flush()

      const auditDb = new DatabaseSync(path.join(dir, ACCOUNT_DB_FILE))
      try {
        auditDb.exec(`
          CREATE TABLE IF NOT EXISTS _test_account_writes (account_id TEXT NOT NULL, at INTEGER NOT NULL);
          CREATE TRIGGER IF NOT EXISTS _trg_audit_account_upd
            AFTER UPDATE ON accounts
            BEGIN INSERT INTO _test_account_writes (account_id, at) VALUES (NEW.id, NEW.updated_at); END;
        `)
      } finally {
        auditDb.close()
      }

      // 推进时钟 25 分钟（足够触发精力与体能恢复），并让 beta 改名（触发全服 sharedWorld / teams 版本变化）
      clock += 25 * 60_000
      const renameB = await fetch(`${base}/api/club/rename`, {
        method: 'POST',
        headers: authB,
        body: JSON.stringify({ name: '贝塔新队名' }),
      })
      expect(renameB.status).toBe(200)

      // 触发后台全服推进（alpha 离线且无 SSE 连接）
      await app.runMatchQueue()
      await app.flush()

      // 审计表应只看到 beta 自己的写入，离线账号 alpha 必须 0 次 accounts SQLite 写入
      const checkDb = new DatabaseSync(path.join(dir, ACCOUNT_DB_FILE))
      try {
        const alphaWrites = (checkDb.prepare('SELECT count(*) AS n FROM _test_account_writes WHERE account_id = ?').get(regA.user.id) as { n: number }).n
        expect(alphaWrites).toBe(0)
      } finally {
        checkDb.close()
      }

      // 随后 alpha 上线拉取 /api/game：内存里依然返回已恢复的最新精力与最新全服队名
      // （距上次在线已超 5 分钟，touchAccountOnline 会记录一次 lastOnlineAt -> 累计 1 次写入）
      const alphaBack = await fetch(`${base}/api/game`, { headers: slimAuthA })
        .then((r) => r.json() as Promise<{ game: GameState; revision: number }>)
      const energyLater = alphaBack.game.roster.find((p) => p.id === trainee.id)!.energy!
      expect(energyLater).toBeGreaterThan(energyAfterTrain)
      expect(alphaBack.game.world?.clubs.some((c) => c.name === '贝塔新队名')).toBe(true)
      await app.flush()

      // 再过 3 分钟（不足 5 分钟不触发 lastOnlineAt 落盘，但足够恢复精力并推进 revision）：不应产生额外 accounts 写入
      clock += 3 * 60_000
      const alphaBack2 = await fetch(`${base}/api/game`, { headers: slimAuthA })
        .then((r) => r.json() as Promise<{ game: GameState; revision: number }>)
      const energyLater2 = alphaBack2.game.roster.find((p) => p.id === trainee.id)!.energy!
      expect(energyLater2).toBeGreaterThan(energyLater)
      expect(alphaBack2.revision).toBeGreaterThan(alphaBack.revision)
      await app.flush()

      const checkDb2 = new DatabaseSync(path.join(dir, ACCOUNT_DB_FILE))
      try {
        const alphaWritesAfterGet = (checkDb2.prepare('SELECT count(*) AS n FROM _test_account_writes WHERE account_id = ?').get(regA.user.id) as { n: number }).n
        expect(alphaWritesAfterGet).toBe(1)
      } finally {
        checkDb2.close()
      }
    } finally {
      await app.shutdown()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('extractAccountColdData 兼容未传 side 的旧版 playerStats 并在正式赛中保留它们', () => {
    const baseGame = createInitialGame(555, '旧档测试')
    baseGame.shared = true
    const rec = makeRecord({ id: 'legacy-no-side', seasonIndex: 1, createdAt: 1000, isLeague: true, lineup: baseGame.lineup })
    rec.playerStats = rec.playerStats.slice(0, 2).map((ps) => {
      const copy: Partial<PlayerMatchStats> = { ...ps }
      delete copy.side
      return copy as PlayerMatchStats
    })
    baseGame.matchHistory = [rec]
    const extracted = extractAccountColdData(baseGame)
    expect(extracted.mutated).toBe(true)
    expect(baseGame.matchHistory[0].playerStats).toHaveLength(2)
  })

  it('AccountStore 自动去重存量重复 id 战报并保留存活 id 的 SQLite 冷明细', async () => {
    const dir = makeDir()
    const baseGame = createInitialGame(556, '去重测试队')
    baseGame.shared = true
    baseGame.season.index = 3
    const ownIds = baseGame.roster.slice(0, 3).map((p) => p.id)

    const dupOld = makeRecord({ id: 'm-dup-ch-1', seasonIndex: 3, createdAt: 1000, isLeague: false, mode: 'friendly', ownPlayerIds: ownIds })
    const dupNew = {
      ...makeRecord({ id: 'm-dup-ch-1', seasonIndex: 3, createdAt: 2000, isLeague: false, mode: 'friendly', ownPlayerIds: ownIds, homeGoals: 4, awayGoals: 0 }),
    }
    const deferredSameTs = {
      ...makeRecord({ id: 'm-dup-mh-1', seasonIndex: 3, createdAt: 3000, isLeague: true, ownPlayerIds: ownIds }),
      detailDeferred: true as const,
      keyEvents: [],
      commentary: [],
    }
    const fullSameTs = makeRecord({ id: 'm-dup-mh-1', seasonIndex: 3, createdAt: 3000, isLeague: true, ownPlayerIds: ownIds, homeGoals: 5, awayGoals: 1 })
    const uniqueOther = makeRecord({ id: 'm-unique-ch-2', seasonIndex: 3, createdAt: 1500, isLeague: false, mode: 'friendly', ownPlayerIds: ownIds })

    baseGame.matchHistory = [deferredSameTs, fullSameTs]
    baseGame.challengeHistory = [dupOld, dupNew, uniqueOther]

    const store = new AccountStore(dir, 1000)
    stores.push(store)
    const acc: Account = {
      id: 'coach_dedupe',
      username: 'coach_dedupe',
      salt: 's',
      passwordHash: 'h',
      game: baseGame,
      revision: 1,
      createdAt: 1000,
      updatedAt: 1000,
    }
    store.save(acc)

    expect(acc.game.matchHistory).toHaveLength(1)
    expect(acc.game.matchHistory[0].score).toEqual({ home: 5, away: 1 })
    expect(acc.game.challengeHistory).toHaveLength(2)
    expect(acc.game.challengeHistory.map((r) => r.id)).toEqual(['m-dup-ch-1', 'm-unique-ch-2'])
    expect(acc.game.challengeHistory[0].score).toEqual({ home: 4, away: 0 })

    // 存活 id 的冷存储明细仍可完整查回（未因删除冗余副本而被误清）
    expect(store.getMatchDetail('coach_dedupe', 'm-dup-ch-1')).toBeTruthy()
    expect(store.getMatchDetail('coach_dedupe', 'm-dup-mh-1')).toBeTruthy()
    await store.flush()
    store.close()

    // 模拟历史库中已落盘的重复战报行，重启 AccountStore 时自动去重并保留原有冷明细
    const db = new DatabaseSync(path.join(dir, ACCOUNT_DB_FILE))
    const row = db.prepare('SELECT game_json FROM accounts WHERE id = ?').get('coach_dedupe') as { game_json: string }
    const legacyGame = JSON.parse(row.game_json) as GameState
    legacyGame.challengeHistory = [
      { ...legacyGame.challengeHistory[0] },
      { ...legacyGame.challengeHistory[0] },
      legacyGame.challengeHistory[1],
    ]
    db.prepare('UPDATE accounts SET game_json = ? WHERE id = ?').run(JSON.stringify(legacyGame), 'coach_dedupe')
    db.close()

    const reloadedStore = new AccountStore(dir, 1000)
    stores.push(reloadedStore)
    const reloaded = reloadedStore.accounts.find((item) => item.id === 'coach_dedupe')!
    expect(reloaded.game.matchHistory).toHaveLength(1)
    expect(reloaded.game.challengeHistory).toHaveLength(2)
    expect(reloadedStore.getMatchDetail('coach_dedupe', 'm-dup-ch-1')).toBeTruthy()
    expect(reloadedStore.getMatchDetail('coach_dedupe', 'm-dup-mh-1')).toBeTruthy()
  })

  it('PUT /api/game 对重复 detailDeferred 挑战去重、保留 2D 轮抽杯新战报，同时维持正式赛季杯服务端权威', async () => {
    const dir = makeDir('fm-put-dedupe-')
    let clock = 2_000_000
    const app = createAppServer({ dataDir: dir, tickMs: 0, registration: 'open', now: () => clock })
    await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
    const addr = app.server.address() as AddressInfo
    const base = `http://127.0.0.1:${addr.port}`

    try {
      const reg = await fetch(`${base}/api/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'coach_put_dedupe', password: 'password123' }),
      }).then((r) => r.json() as Promise<{ token: string; game: GameState; revision: number }>)

      const headers = { Authorization: `Bearer ${reg.token}`, 'Content-Type': 'application/json' }
      const ownIds = reg.game.roster.slice(0, 3).map((p) => p.id)

      const existingFriendly = makeRecord({ id: 'm-fr-existing', seasonIndex: 3, createdAt: clock - 5000, isLeague: false, mode: 'friendly', ownPlayerIds: ownIds })

      const putSeed = await fetch(`${base}/api/game`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ game: { ...reg.game, challengeHistory: [existingFriendly] }, baseRevision: reg.revision }),
      }).then((r) => r.json() as Promise<{ revision: number }>)

      // 重复 detailDeferred 会合并成 1 条；2D 轮抽杯(mode:'friendly', cupId:'season-event-draft') 会被保留；客户端伪造的正式赛季杯(mode:'cup', cupId:'season-champions') 仍被过滤
      const draftLiveRecord = makeRecord({ id: 'm-draft-4-999-swiss-r1-m1-C', seasonIndex: 4, createdAt: clock - 1000, isLeague: false, mode: 'friendly', cupId: 'season-event-draft', ownPlayerIds: ownIds })
      const forgedOfficialCup = makeRecord({ id: 'm-forged-official-cup', seasonIndex: 4, createdAt: clock - 500, isLeague: false, mode: 'cup', cupId: 'season-champions', ownPlayerIds: ownIds })
      const dupDeferred = {
        id: 'm-fr-existing',
        createdAt: existingFriendly.createdAt,
        mode: 'friendly' as const,
        playerStats: [],
        detailDeferred: true as const,
      }

      const putDup = await fetch(`${base}/api/game`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          game: {
            ...reg.game,
            challengeHistory: [forgedOfficialCup, draftLiveRecord, dupDeferred, dupDeferred, dupDeferred],
          },
          baseRevision: putSeed.revision,
        }),
      })
      expect(putDup.status).toBe(200)

      const after = await fetch(`${base}/api/game`, { headers }).then((r) => r.json() as Promise<{ game: GameState }>)
      const frCount = after.game.challengeHistory.filter((r) => r.id === 'm-fr-existing').length
      expect(frCount).toBe(1)
      expect(after.game.challengeHistory.some((r) => r.id === 'm-draft-4-999-swiss-r1-m1-C')).toBe(true)
      expect(after.game.challengeHistory.some((r) => r.id === 'm-forged-official-cup')).toBe(false)
    } finally {
      await app.shutdown()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
