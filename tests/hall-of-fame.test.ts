import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createAppServer, type AppServer } from '../server/app.ts'
import { createWorldGame, advanceWorldSeason } from '../src/game/world.ts'
import { joinRoster, releasePlayer } from '../src/game/market.ts'
import { ensureClubShirtNumbers, preserveShirtNumbers, setShirtNumbers } from '../src/game/shirt-numbers.ts'
import {
  HOF_MIN_APPS,
  HOF_MIN_CLEAN_SHEETS,
  HOF_MIN_GOAL_CONTRIBUTIONS,
  HOF_MIN_TITLE_APPS,
  HOF_MIN_TITLES,
  MAX_RETIRED_NUMBERS,
  archiveDepartingLegend,
  collectHallOfFameOverview,
  evaluateHallOfFameEligibility,
  inductHallOfFame,
  publicHallOfFameOf,
  retireShirtNumber,
  retiredNumberSet,
  unretireShirtNumber,
} from '../src/game/hall-of-fame.ts'
import type { GameState, MatchRecord, Player, PlayerMatchStats } from '../src/game/types.ts'
import { clubRosterPanel } from '../src/ui/club-view.ts'
import { renderClub } from '../src/ui/screens/club.ts'
import { game as uiGame, setGame, ui } from '../src/ui/state.ts'

function makeOfficialRecord(
  id: string,
  seasonIndex: number,
  playerStats: Partial<PlayerMatchStats>[],
  options: {
    isLeague?: boolean
    mode?: MatchRecord['mode']
    cupId?: string
    homeId?: string
    awayId?: string
    score?: { home: number; away: number }
  } = {},
): MatchRecord {
  const isLeague = options.isLeague ?? true
  return {
    id,
    seed: 1,
    createdAt: 1_700_000_000_000,
    seasonIndex,
    durationSeconds: 900,
    isLeague,
    ...(options.mode ? { mode: options.mode } : {}),
    ...(options.cupId ? { cupId: options.cupId } : {}),
    homeId: options.homeId ?? 'player',
    awayId: options.awayId ?? 'ai-1',
    homeName: '我队',
    awayName: '客队',
    score: options.score ?? { home: 2, away: 0 },
    result: 'win',
    stats: {
      home: { possession: 55, shots: 10, shotsOnTarget: 5, xg: 1.5, goals: 2, passes: 400, passesCompleted: 350, tackles: 10, interceptions: 8, fouls: 5, corners: 4, yellowCards: 0, redCards: 0, distance: 105000 },
      away: { possession: 45, shots: 6, shotsOnTarget: 2, xg: 0.7, goals: 0, passes: 300, passesCompleted: 240, tackles: 8, interceptions: 6, fouls: 6, corners: 2, yellowCards: 1, redCards: 0, distance: 102000 },
    },
    playerStats: playerStats.map((row, idx) => ({
      playerId: `home:${row.sourceId ?? `p${idx}`}`,
      sourceId: row.sourceId ?? `p${idx}`,
      name: row.name ?? `球员${idx}`,
      side: row.side ?? 'home',
      position: row.position ?? 'ST',
      number: row.number ?? 10,
      minutes: row.minutes ?? 90,
      passes: 20,
      passesCompleted: 18,
      shots: 2,
      goals: row.goals ?? 0,
      assists: row.assists ?? 0,
      saves: row.saves ?? 0,
      goalsConceded: row.goalsConceded,
      tackles: 1,
      interceptions: 1,
      distance: 9000,
      staminaLeft: 0.7,
      touches: 30,
    })),
    skillStats: [],
    failureStats: [],
    keyEvents: [],
    instructions: [],
    lineup: {
      formationId: '4-3-3',
      starters: [],
      bench: [],
      tactics: { attack: 'balanced', passing: 'mixed', tempo: 'normal', line: 'mid', press: 'mid' },
    },
    opponentId: 'ai-1',
  }
}

function appendOfficialMatches(
  game: GameState,
  player: Pick<Player, 'id' | 'name' | 'number'>,
  count: number,
  opts: {
    seasonIndex?: number
    goalsPerMatch?: number
    assistsPerMatch?: number
    position?: PlayerMatchStats['position']
    goalsConceded?: number
    saves?: number
    isLeague?: boolean
    mode?: MatchRecord['mode']
    cupId?: string
    side?: 'home' | 'away'
    homeId?: string
    awayId?: string
    prefix?: string
  } = {},
) {
  const prefix = opts.prefix ?? `rec-${player.id}`
  for (let i = 0; i < count; i++) {
    game.matchHistory.push(
      makeOfficialRecord(
        `${prefix}-${i}`,
        opts.seasonIndex ?? 1,
        [{
          sourceId: player.id,
          name: player.name,
          number: player.number,
          side: opts.side ?? 'home',
          position: opts.position ?? 'ST',
          minutes: 90,
          goals: opts.goalsPerMatch ?? 0,
          assists: opts.assistsPerMatch ?? 0,
          goalsConceded: opts.goalsConceded,
          saves: opts.saves ?? 0,
        }],
        {
          isLeague: opts.isLeague ?? true,
          mode: opts.mode,
          cupId: opts.cupId,
          homeId: opts.homeId ?? 'player',
          awayId: opts.awayId ?? 'ai-1',
          score: { home: 2, away: opts.goalsConceded ?? 0 },
        },
      ),
    )
  }
}

describe('俱乐部名人堂：高门槛判定与正式赛统计', () => {
  it('严格校验四条高门槛边界（100场 / 80造球 / 门将45零封 / 2冠+60场）', () => {
    expect(HOF_MIN_APPS).toBe(100)
    expect(HOF_MIN_GOAL_CONTRIBUTIONS).toBe(80)
    expect(HOF_MIN_CLEAN_SHEETS).toBe(45)
    expect(HOF_MIN_TITLES).toBe(2)
    expect(HOF_MIN_TITLE_APPS).toBe(60)
    expect(MAX_RETIRED_NUMBERS).toBe(5)

    // 边界未达标
    expect(evaluateHallOfFameEligibility({ apps: 99, goals: 40, assists: 39, cleanSheets: 50, saves: 0, titles: 1 }, false).eligible).toBe(false)
    expect(evaluateHallOfFameEligibility({ apps: 59, goals: 10, assists: 10, cleanSheets: 0, saves: 0, titles: 3 }, false).eligible).toBe(false)
    expect(evaluateHallOfFameEligibility({ apps: 90, goals: 0, assists: 0, cleanSheets: 44, saves: 200, titles: 0 }, true).eligible).toBe(false)

    // 1. 百场功勋
    const r1 = evaluateHallOfFameEligibility({ apps: 100, goals: 5, assists: 5, cleanSheets: 0, saves: 0, titles: 0 }, false)
    expect(r1.eligible).toBe(true)
    expect(r1.reasons).toContain('百场功勋')

    // 2. 锋线传奇
    const r2 = evaluateHallOfFameEligibility({ apps: 55, goals: 52, assists: 28, cleanSheets: 0, saves: 0, titles: 0 }, false)
    expect(r2.eligible).toBe(true)
    expect(r2.reasons).toContain('锋线传奇')

    // 3. 铜墙铁壁（仅门将有效）
    const r3 = evaluateHallOfFameEligibility({ apps: 70, goals: 0, assists: 0, cleanSheets: 45, saves: 180, titles: 0 }, true)
    expect(r3.eligible).toBe(true)
    expect(r3.reasons).toContain('铜墙铁壁')

    // 4. 冠军功臣（2冠 + 60场）
    const r4 = evaluateHallOfFameEligibility({ apps: 60, goals: 8, assists: 12, cleanSheets: 0, saves: 0, titles: 2 }, false)
    expect(r4.eligible).toBe(true)
    expect(r4.reasons).toContain('冠军功臣')
  })

  it('只统计效力本俱乐部期间的正式赛，排除友谊赛/PvE/对手方出场，支持旧档已离队传奇回溯', () => {
    const game = createWorldGame(9101)
    const star = game.roster.find((p) => p.positions.GK === 0)!
    star.number = 10

    // 120 场友谊赛 + 50 场对手方联赛均不应计入
    appendOfficialMatches(game, star, 120, { isLeague: false, mode: 'friendly', goalsPerMatch: 2, prefix: 'friendly' })
    appendOfficialMatches(game, star, 50, { isLeague: true, side: 'away', homeId: 'player', awayId: 'ai-1', goalsPerMatch: 2, prefix: 'opp' })
    expect(collectHallOfFameOverview(game).eligibleCandidates.some((c) => c.playerId === star.id)).toBe(false)

    // 加上 60 场正式赛（S1 30场 + S2 30场）且随队拿 S1 联赛冠军 + S2 传奇杯冠军 -> 冠军功臣达标
    appendOfficialMatches(game, star, 30, { seasonIndex: 1, isLeague: true, prefix: 's1' })
    appendOfficialMatches(game, star, 28, { seasonIndex: 2, isLeague: true, prefix: 's2' })
    appendOfficialMatches(game, star, 2, { seasonIndex: 2, isLeague: false, mode: 'cup', cupId: 'season-legend', prefix: 's2-cup' })
    game.seasonHistory = [{ ...structuredClone(game.season), index: 1, finished: true, champion: 'player' }]
    game.pve = {
      ...(game.pve ?? { legends: {}, peak: { cleared: 0, history: [] }, cups: {}, trophies: [] }),
      trophies: [{ cupId: 'season-legend', cupName: '传奇杯', seasonIndex: 2, wonAt: Date.now(), finalOpponent: '对手', finalScore: { home: 2, away: 1 } }],
    }

    const overview = collectHallOfFameOverview(game)
    const found = overview.eligibleCandidates.find((c) => c.playerId === star.id)
    expect(found).toBeDefined()
    expect(found!.stats.apps).toBe(60)
    expect(found!.stats.titles).toBe(2)
    expect(found!.eligibility.reasons).toContain('冠军功臣')

    // 回溯历史：一名早已不在名单/候选里的旧档离队名宿，只要战报里有 >=100 场正式赛，也能被发现并收录
    appendOfficialMatches(game, { id: 'legacy-hero', name: '老队长', number: 7 }, 105, { seasonIndex: 1, position: 'CM', prefix: 'legacy' })
    const legacy = collectHallOfFameOverview(game).eligibleCandidates.find((c) => c.playerId === 'legacy-hero')
    expect(legacy).toBeDefined()
    expect(legacy!.status).toBe('departed')
    expect(legacy!.shirtNumber).toBe(7)
  })
})

describe('俱乐部名人堂与退役球衣号码：收录、封存、上限与解封传承', () => {
  it('现役达标可先收录但不可封存；退役/离队后方可封存；最多 5 个号码，支持解封传承并阻断占用', () => {
    const game = createWorldGame(9202)
    game.roster.forEach((p, idx) => { p.number = idx + 1 })
    // 确保有多余人员以便解约测试
    const extra = structuredClone(game.roster[2]!)
    extra.id = 'bench-extra'
    extra.name = '替补小将'
    extra.number = 55
    game.roster.push(extra)

    const captain = game.roster.find((p) => p.positions.GK === 0 && !game.lineup.starters.some((s) => s.playerId === p.id))
      ?? game.roster.find((p) => p.positions.GK === 0)!
    captain.number = 10
    // 保证其他球员没人穿 10
    for (const p of game.roster) if (p.id !== captain.id && p.number === 10) p.number = 88

    appendOfficialMatches(game, captain, 105, { goalsPerMatch: 1, prefix: 'cap' })

    // 1. 现役收录成功
    const inducted = inductHallOfFame(game, { playerId: captain.id, tribute: '  一生蓝白，永恒队长  ' })
    expect(inducted.ok).toBe(true)
    if (inducted.ok) {
      expect(inducted.entry.status).toBe('active')
      expect(inducted.entry.tribute).toBe('一生蓝白，永恒队长')
    }

    // 2. 现役期间封存被拒
    const blockedActive = retireShirtNumber(game, { playerId: captain.id })
    expect(blockedActive.ok).toBe(false)
    if (!blockedActive.ok) expect(blockedActive.error).toContain('退役或离队后')

    // 3. 离队解约后归档状态更新为 departed，可以封存 #10
    const released = releasePlayer(game, captain.id)
    expect(released.ok).toBe(true)
    expect(game.hallOfFame!.entries[0]!.status).toBe('departed')

    // 若现役另一名球员占用了 #10，封存会被拦截
    const wearer = game.roster[0]!
    const prevWearerNum = wearer.number
    wearer.number = 10
    const blockedConflict = retireShirtNumber(game, { playerId: captain.id })
    expect(blockedConflict.ok).toBe(false)
    if (!blockedConflict.ok) expect(blockedConflict.error).toContain(wearer.name)
    wearer.number = prevWearerNum

    // 换号后成功封存 #10
    const retired = retireShirtNumber(game, { playerId: captain.id, note: '永远的十号' })
    expect(retired.ok).toBe(true)
    expect(retiredNumberSet(game).has(10)).toBe(true)

    // 4. 球衣号码分配与新援入队均跳过退役号码 #10
    const badAssign = setShirtNumbers(game, [{ playerId: wearer.id, number: 10 }])
    expect(badAssign.ok).toBe(false)
    if (!badAssign.ok) expect(badAssign.error).toContain(captain.name)

    const newcomer = { ...structuredClone(wearer), id: 'new-10', name: '新援', number: 10 }
    joinRoster(game, newcomer)
    expect(newcomer.number).not.toBe(10)
    expect(game.roster.every((p) => p.number !== 10)).toBe(true)

    // preserveShirtNumbers 同样跳过退役号码
    const incoming = structuredClone(game.roster)
    incoming[0]!.number = 10
    preserveShirtNumbers(game.roster, incoming, retiredNumberSet(game))
    expect(incoming.every((p) => p.number !== 10)).toBe(true)
    ensureClubShirtNumbers(game)
    expect(game.roster.every((p) => p.number !== 10)).toBe(true)

    // 5. 验证上限 5 个退役号码
    for (let i = 1; i <= 5; i++) {
      const num = 60 + i
      const leg = { id: `hof-leg-${i}`, name: `名宿${i}`, number: num }
      appendOfficialMatches(game, leg, 102, { prefix: `leg-${i}` })
      expect(inductHallOfFame(game, { playerId: leg.id }).ok).toBe(true)
      const res = retireShirtNumber(game, { playerId: leg.id })
      if (i <= 4) expect(res.ok).toBe(true)
      else {
        expect(res.ok).toBe(false)
        if (!res.ok) expect(res.error).toContain('最多封存 5')
      }
    }
    expect(game.hallOfFame!.retiredNumbers).toHaveLength(5)

    // 6. 解封传承：释放 #10，名宿仍留在名人堂，现役球员可重新穿 #10
    const unretired = unretireShirtNumber(game, 10)
    expect(unretired.ok).toBe(true)
    expect(retiredNumberSet(game).has(10)).toBe(false)
    expect(game.hallOfFame!.entries.some((e) => e.playerId === captain.id)).toBe(true)
    expect(setShirtNumbers(game, [{ playerId: wearer.id, number: 10 }]).ok).toBe(true)
    expect(wearer.number).toBe(10)
  })

  it('赛季末 retireAndRegen 退役时自动将未入选的合资格传奇归档到 candidates', () => {
    const game = createWorldGame(9303)
    const veteran = game.roster.find((p) => p.positions.GK === 0)!
    veteran.age = 42
    veteran.retiringSeason = game.season.index
    veteran.number = 9
    appendOfficialMatches(game, veteran, 108, { goalsPerMatch: 1, prefix: 'vet' })
    game.season.finished = true
    game.season.round = 38
    for (const f of game.season.fixtures) f.played = true
    game.world!.divisions.forEach((d) => {
      d.finished = true
      d.round = 38
      for (const f of d.fixtures) f.played = true
    })

    const rolled = advanceWorldSeason(game)
    expect(rolled.ok).toBe(true)
    expect(game.roster.some((p) => p.id === veteran.id)).toBe(false)
    const archived = game.hallOfFame?.candidates?.find((c) => c.playerId === veteran.id)
    expect(archived).toBeDefined()
    expect(archived!.status).toBe('retired')
    expect(archived!.stats.apps).toBeGreaterThanOrEqual(108)

    // 即使清空历史战报，归档快照仍可完成追认收录与封存号码
    game.matchHistory = []
    const inducted = inductHallOfFame(game, { playerId: veteran.id })
    expect(inducted.ok).toBe(true)
    if (inducted.ok) expect(inducted.entry.status).toBe('retired')
  })
})

const servers: AppServer[] = []
const dirs: string[] = []
const savedGame = uiGame
const savedClubTab = ui.clubTab

afterEach(() => {
  while (servers.length) servers.pop()!.close()
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true })
  setGame(savedGame)
  ui.clubTab = savedClubTab
})

async function startServer(existingDir?: string) {
  const dataDir = existingDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'fm-hof-'))
  if (!existingDir) dirs.push(dataDir)
  const app = createAppServer({ dataDir, staticDir: path.resolve('dist'), tickMs: 0 })
  servers.push(app)
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  return { app, dataDir, base: `http://127.0.0.1:${(app.server.address() as AddressInfo).port}` }
}

async function register(base: string, username: string) {
  const data = await (await fetch(`${base}/api/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'secret123' }),
  })).json() as { token: string }
  return { Authorization: `Bearer ${data.token}`, 'Content-Type': 'application/json' }
}

async function login(base: string, username: string) {
  const data = await (await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'secret123' }),
  })).json() as { token: string }
  return { Authorization: `Bearer ${data.token}`, 'Content-Type': 'application/json' }
}

describe('俱乐部名人堂：联机服务端权威接口、防篡改与全服公开展示', () => {
  it('支持联机收录/封存/解封、阻止 PUT /api/game 篡改名人堂、并向其他玩家公开展示', async () => {
    const first = await startServer()
    let base = first.base
    let one = await register(base, 'hof_owner')
    let two = await register(base, 'hof_visitor')

    const worldInit = await (await fetch(`${base}/api/world/teams`, { headers: one })).json() as { ownClubId: string }
    const ownClubId = worldInit.ownClubId
    const loaded = await (await fetch(`${base}/api/game`, { headers: one })).json() as { game: GameState; revision: number }

    // 1. 尝试通过 PUT /api/game 伪造名人堂成员会被服务端拦下并复原
    const forged = structuredClone(loaded.game)
    forged.hallOfFame = {
      entries: [{
        playerId: 'fake-id',
        name: '伪造名宿',
        position: 'ST',
        shirtNumber: 9,
        fromSeason: 1,
        toSeason: 1,
        peakCa: 1200,
        stats: { apps: 200, goals: 200, assists: 50, cleanSheets: 0, saves: 0, titles: 5 },
        reasons: ['百场功勋'],
        status: 'retired',
        inductedAt: Date.now(),
        inductedSeason: 1,
      }],
      retiredNumbers: [],
    }
    const putRes = await fetch(`${base}/api/game`, {
      method: 'PUT',
      headers: one,
      body: JSON.stringify({ game: forged, baseRevision: loaded.revision }),
    })
    expect(putRes.status).toBe(200)
    const putJson = await putRes.json() as { revision: number; resync?: boolean }
    expect(putJson.resync).toBe(true)

    const afterPut = await (await fetch(`${base}/api/game`, { headers: one })).json() as { game: GameState; revision: number }
    expect(afterPut.game.hallOfFame).toBeUndefined()

    // 2. 通过 SQLite 注入真实历史正式赛战报后重启服务器，验证服务端冷热战报统计与正规接口
    first.app.close()
    servers.pop()
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(path.join(first.dataDir, 'accounts.sqlite'))
    const row = db.prepare('SELECT id, game_json FROM accounts WHERE username = ?').get('hof_owner') as { id: string; game_json: string }
    const storedGame = JSON.parse(row.game_json) as GameState
    for (let i = 0; i < 105; i++) {
      storedGame.matchHistory.push(makeOfficialRecord(`srv-hof-${i}`, 1, [{
        sourceId: 'srv-legend-99',
        name: '服务端传奇',
        number: 99,
        position: 'ST',
        minutes: 90,
        goals: 1,
      }]))
    }
    db.prepare('UPDATE accounts SET game_json = ? WHERE id = ?').run(JSON.stringify(storedGame), row.id)
    db.close()

    const restarted = await startServer(first.dataDir)
    base = restarted.base
    one = await login(base, 'hof_owner')
    two = await login(base, 'hof_visitor')

    const reloaded = await (await fetch(`${base}/api/game`, { headers: one })).json() as { game: GameState; revision: number }
    // 确保现役没有人穿 99 号
    const wearer99 = reloaded.game.roster.find((p) => p.number === 99)
    let rev = reloaded.revision
    if (wearer99) {
      const used = new Set(reloaded.game.roster.map((p) => p.number))
      const freeNum = Array.from({ length: 98 }, (_, idx) => idx + 1).find((n) => !used.has(n))!
      const sw = await fetch(`${base}/api/club/shirt-numbers`, {
        method: 'POST',
        headers: one,
        body: JSON.stringify({ numbers: [{ playerId: wearer99.id, number: freeNum }], baseRevision: rev }),
      })
      expect(sw.status).toBe(200)
      rev = ((await sw.json()) as { revision: number }).revision
    }

    // 3. 不合资格球员走正规接口被 400 拒绝
    const badInduct = await fetch(`${base}/api/club/hall-of-fame/induct`, {
      method: 'POST',
      headers: one,
      body: JSON.stringify({ playerId: reloaded.game.roster[0]!.id, baseRevision: rev }),
    })
    expect(badInduct.status).toBe(400)

    // 4. 合资格离队名宿通过正规接口收录成功
    const okInduct = await fetch(`${base}/api/club/hall-of-fame/induct`, {
      method: 'POST',
      headers: one,
      body: JSON.stringify({ playerId: 'srv-legend-99', tribute: '传奇射手', baseRevision: rev }),
    })
    expect(okInduct.status).toBe(200)
    const inductedBody = await okInduct.json() as { revision: number; game: GameState }
    rev = inductedBody.revision
    expect(inductedBody.game.hallOfFame?.entries).toHaveLength(1)
    expect(inductedBody.game.hallOfFame?.entries[0]!.tribute).toBe('传奇射手')

    // 5. 封存 #99 号球衣
    const okRetire = await fetch(`${base}/api/club/hall-of-fame/retire-number`, {
      method: 'POST',
      headers: one,
      body: JSON.stringify({ playerId: 'srv-legend-99', number: 99, baseRevision: rev }),
    })
    expect(okRetire.status).toBe(200)
    const retiredBody = await okRetire.json() as { revision: number; game: GameState }
    rev = retiredBody.revision
    expect(retiredBody.game.hallOfFame?.retiredNumbers.map((r) => r.number)).toEqual([99])

    // 6. 试图通过 /api/club/shirt-numbers 分配已封存的 #99 被 400 拦截
    const blockedAssign = await fetch(`${base}/api/club/shirt-numbers`, {
      method: 'POST',
      headers: one,
      body: JSON.stringify({ numbers: [{ playerId: retiredBody.game.roster[0]!.id, number: 99 }], baseRevision: rev }),
    })
    expect(blockedAssign.status).toBe(400)

    // 7. 其他玩家查看该俱乐部详情，能看到公开的名人堂与退役球衣
    const publicDetail = await (await fetch(`${base}/api/world/club?id=${ownClubId}`, { headers: two })).json() as {
      club: { hallOfFame?: { entries: { playerId: string }[]; retiredNumbers: { number: number }[] } }
    }
    expect(publicDetail.club.hallOfFame?.entries.map((e) => e.playerId)).toEqual(['srv-legend-99'])
    expect(publicDetail.club.hallOfFame?.retiredNumbers.map((r) => r.number)).toEqual([99])

    // 8. 解封传承 #99
    const okUnretire = await fetch(`${base}/api/club/hall-of-fame/unretire-number`, {
      method: 'POST',
      headers: one,
      body: JSON.stringify({ number: 99, baseRevision: rev }),
    })
    expect(okUnretire.status).toBe(200)
    const unretiredBody = await okUnretire.json() as { game: GameState }
    expect(unretiredBody.game.hallOfFame?.retiredNumbers).toEqual([])
    expect(unretiredBody.game.hallOfFame?.entries).toHaveLength(1)
  })
})

describe('俱乐部名人堂：前端页面与公开名片渲染', () => {
  it('名人堂页签、球衣号码页封存提示条与公开俱乐部详情均正确渲染球衣荣誉墙', () => {
    const game = createWorldGame(9404)
    game.roster.forEach((p, idx) => { p.number = idx + 1 })
    appendOfficialMatches(game, { id: 'ui-legend', name: '巴蒂斯图塔', number: 9 }, 112, { goalsPerMatch: 1, prefix: 'ui-leg' })
    game.roster.forEach((p) => { if (p.number === 9) p.number = 77 })
    expect(inductHallOfFame(game, { playerId: 'ui-legend', tribute: '战神归来' }).ok).toBe(true)
    expect(retireShirtNumber(game, { playerId: 'ui-legend', number: 9 }).ok).toBe(true)

    // 再准备一名合资格待收录现役球员
    const activeHero = game.roster[1]!
    appendOfficialMatches(game, activeHero, 102, { prefix: 'ui-active' })
    archiveDepartingLegend(game, { ...structuredClone(activeHero), id: 'dummy-unused' }, 'departed')

    setGame(game)
    ui.clubTab = 'hall-of-fame'
    const hofHtml = renderClub()
    expect(hofHtml).toContain('退役球衣荣誉墙')
    expect(hofHtml).toContain('永久封存 #9')
    expect(hofHtml).toContain('巴蒂斯图塔')
    expect(hofHtml).toContain('战神归来')
    expect(hofHtml).toContain('data-action="hof-unretire-number"')
    expect(hofHtml).toContain('data-action="hof-induct"')
    expect(hofHtml).toContain('club-jersey')

    ui.clubTab = 'shirt-numbers'
    const numbersHtml = renderClub()
    expect(numbersHtml).toContain('已退役封存的球衣号码')
    expect(numbersHtml).toContain('#9')
    expect(numbersHtml).toContain('巴蒂斯图塔')

    const hofPublic = publicHallOfFameOf(game)!
    const publicHtml = clubRosterPanel({
      id: 'other-club',
      name: '传奇豪门',
      color: '#2563eb',
      tier: 'champions',
      formationId: '4-3-3',
      players: [],
      hallOfFame: hofPublic,
    })
    expect(publicHtml).toContain('俱乐部名人堂 & 退役球衣')
    expect(publicHtml).toContain('永久封存 #9')
    expect(publicHtml).toContain('巴蒂斯图塔')
  })
})
