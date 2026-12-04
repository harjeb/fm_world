import { describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import { finishMatch, restoreActiveEngine } from '../src/game/actions.ts'
import { startChallengeAgainstTeam } from '../src/game/season.ts'
import { buildPeakTeam } from '../src/game/peak.ts'
import { ensurePve } from '../src/game/pve.ts'
import { STANDARD_MATCH_ENVIRONMENT, type MatchEnvironment } from '../src/game/match/environment.ts'
import { validatePeakSave, preservePeakAttempts } from '../server/peak-guard.ts'
import { PEAK_DAILY_LIMIT } from '../src/game/peak-attempts.ts'
import { teamInputFromLineup } from '../src/game/match/setup.ts'
import { GOAL_Y, PITCH_LENGTH } from '../src/game/match/team.ts'
import type { GameState, MatchRecord } from '../src/game/types.ts'

const E8: MatchEnvironment = { ...STANDARD_MATCH_ENVIRONMENT, windDir: 'E', windSpeed: 8 }
const W8: MatchEnvironment = { ...STANDARD_MATCH_ENVIRONMENT, windDir: 'W', windSpeed: 8 }
const NOW = Date.UTC(2026, 11, 3, 4)

function inputs(seed = 313) {
  const game = createInitialGame(seed)
  const input = teamInputFromLineup(game.roster, game.lineup, { id: 'p', name: 'P', color: '#fff', accent: '#000' })
  return { home: input, away: structuredClone(input) }
}

/* ---------- 1. MatchEngine 分步定位球：落点与结算时机 ---------- */

type SetPieceInternals = {
  state: MatchEngine['state']
  beginSetPieceAction(sp: unknown): void
  releaseContinuousAction(action: unknown): void
  resolveContinuousAction(action: unknown): void
  executeSetPiece(): unknown
  resolveAerial(...args: unknown[]): unknown
  deliverFreeKick(...args: unknown[]): unknown
  crossLanding(from: { x: number; y: number }, intended: { x: number; y: number }): { to: { x: number; y: number }; span: number }
}

function cornerEngine(environment: MatchEnvironment | undefined, rulesVersion?: number): SetPieceInternals {
  const { home, away } = inputs()
  return new MatchEngine({
    seed: 5, home, away, knockout: false, environment, ...(rulesVersion ? { rulesVersion } : {}),
  }) as unknown as SetPieceInternals
}

/** 捕获结算实际收到的落点。 */
function spy(engine: SetPieceInternals, name: 'resolveAerial' | 'deliverFreeKick'): { point?: { x: number; y: number } } {
  const captured: { point?: { x: number; y: number } } = {}
  const target = engine as unknown as Record<string, (...args: unknown[]) => unknown>
  const original = target[name]
  target[name] = function (this: unknown, ...args: unknown[]) {
    captured.point = (name === 'resolveAerial' ? args[2] : args[3]) as { x: number; y: number }
    return original.apply(this, args)
  }
  return captured
}

function runContinuousSetPiece(engine: SetPieceInternals, pending: unknown): { flight: { to: { x: number; y: number }; endsAt: number } | undefined; action: { resolveAt: number; choice: { point: { x: number; y: number } } } } {
  engine.state.pendingSetPiece = pending as never
  engine.beginSetPieceAction(pending)
  const action = engine.state.action as never as { releaseAt: number; resolveAt: number; flight?: { to: { x: number; y: number }; endsAt: number }; choice: { point: { x: number; y: number } } }
  engine.state.clock = action.releaseAt
  engine.releaseContinuousAction(action)
  engine.state.clock = action.resolveAt
  engine.state.ball = { ...action.flight!.to, ownerId: null, justReceived: false }
  engine.resolveContinuousAction(action)
  return { flight: action.flight, action }
}

describe('分步定位球：受风落点只算一次，球路与结算共用', () => {
  it('角球：争顶收到的坐标等于 flight.to，且结算不早于球落地', () => {
    const engine = cornerEngine(E8)
    const captured = spy(engine, 'resolveAerial')
    const { flight, action } = runContinuousSetPiece(engine, { type: 'corner', teamSide: 'home', x: 104, y: 1 })
    expect(flight).toBeDefined()
    expect(captured.point).toEqual(flight!.to)
    expect(action.choice.point).toEqual(flight!.to)
    // 落点必须被风推离默认禁区点（家队攻 +x，东风把球推向 -y）
    expect(flight!.to.y).toBeLessThan(GOAL_Y)
    expect(action.resolveAt).toBeGreaterThanOrEqual(flight!.endsAt)
  })

  it('无风时角球落点仍是默认禁区点（旧行为不变）', () => {
    const engine = cornerEngine(undefined)
    const captured = spy(engine, 'resolveAerial')
    const { flight } = runContinuousSetPiece(engine, { type: 'corner', teamSide: 'home', x: 104, y: 1 })
    expect(flight!.to.x).toBeCloseTo(PITCH_LENGTH - 8, 6)
    expect(flight!.to.y).toBeCloseTo(GOAL_Y, 6)
    expect(captured.point).toEqual(flight!.to)
  })

  it('任意球传中：交付落点等于 flight.to，不再回落到默认点', () => {
    const engine = cornerEngine(E8)
    const captured = spy(engine, 'deliverFreeKick')
    const { flight } = runContinuousSetPiece(engine, { type: 'free_kick', teamSide: 'home', x: 65, y: 30 })
    expect(flight).toBeDefined()
    expect(captured.point).toEqual(flight!.to)
    expect(captured.point).not.toEqual({ x: PITCH_LENGTH - 8, y: GOAL_Y })
  })

  it('半场结束：球路和结算都被本节终点截断，落点仍等于 flight.to', () => {
    const engine = cornerEngine(E8)
    const periodEnd = engine.state.durationSeconds / 2
    engine.state.clock = periodEnd - 0.05
    const captured = spy(engine, 'resolveAerial')
    const { flight, action } = runContinuousSetPiece(engine, { type: 'corner', teamSide: 'home', x: 104, y: 1 })
    expect(flight!.endsAt).toBeLessThanOrEqual(periodEnd + 1e-6)
    expect(action.resolveAt).toBeLessThanOrEqual(periodEnd + 1e-6)
    expect(captured.point).toEqual(flight!.to)
  })

  it('批量（v2）路径：争顶同样用受风落点', () => {
    const engine = cornerEngine(E8, 2)
    const captured = spy(engine, 'resolveAerial')
    engine.state.pendingSetPiece = { type: 'corner', teamSide: 'home', x: 104, y: 1 } as never
    engine.executeSetPiece()
    expect(captured.point).toBeDefined()
    // prepareCorner 会把开球点挪到角旗：x = goalX - dir * 1.5，y 取近侧 2。
    const flag = { x: PITCH_LENGTH - 1.5, y: 2 }
    const expected = engine.crossLanding(flag, { x: PITCH_LENGTH - 8, y: GOAL_Y })
    // 批量路径在出球时算一次，落点等于 crossLanding 的结果（不叠加两次）
    expect(captured.point!.y).toBeCloseTo(expected.to.y, 3)
    expect(captured.point!.y).toBeLessThan(GOAL_Y)
  })
})

/* ---------- 2. PES：传中预测与实际飞行一致 ---------- */

type PesInternals = {
  predictCrossLanding(from: { x: number; y: number }, nominal: { x: number; y: number }): { to: { x: number; y: number }; seconds: number }
  launchCross(taker: unknown, spot: { x: number; y: number }, intended: number, result: 'ok' | null, setResult: boolean, interceptor?: number, setPiece?: boolean): void
  updateBall(dt: number): void
}

function predictAndFly(environment: MatchEnvironment | undefined) {
  const { home, away } = inputs()
  const engine = new PesEngine({ seed: 11, home, away, knockout: false, durationSeconds: 900, ...(environment ? { environment } : {}) })
  const match = engine.game.match
  const internals = match as unknown as PesInternals
  const taker = match.teams[0].players.find((entry) => entry.slot > 0)!
  const dir = match.teams[0].dir
  const nominal = { x: taker.pos.x + 22 * dir, y: taker.pos.y + 6 }
  const predicted = internals.predictCrossLanding(taker.pos, nominal)
  internals.launchCross(taker, nominal, -1, 'ok', false, -1, true)
  let elapsed = 0
  const dt = match.spec.DT
  // 与 updateBall 的空中分支判据一致：不满足 z > 0.01 或 vz > 0.01 就转入地面滚动。
  while (match.ball.z > 0.01 || match.ball.vz > 0.01) {
    internals.updateBall(dt)
    elapsed += dt
  }
  return { predicted, actual: { x: match.ball.x, y: match.ball.y }, seconds: elapsed }
}

describe('PES：预测点与实际首次触地一致', () => {
  it('无风：预测与实际落点一致（阻力也算进去）', () => {
    const { predicted, actual, seconds } = predictAndFly(undefined)
    expect(actual.x).toBeCloseTo(predicted.to.x, 2)
    expect(actual.y).toBeCloseTo(predicted.to.y, 2)
    expect(seconds).toBeCloseTo(predicted.seconds, 2)
  })

  it('东风与西风：预测把风算进去，且两个风向的横向落点相反', () => {
    const east = predictAndFly(E8)
    const west = predictAndFly(W8)
    expect(east.actual.x).toBeCloseTo(east.predicted.to.x, 2)
    expect(east.actual.y).toBeCloseTo(east.predicted.to.y, 2)
    expect(west.actual.x).toBeCloseTo(west.predicted.to.x, 2)
    expect(west.actual.y).toBeCloseTo(west.predicted.to.y, 2)
    expect(east.actual.y).toBeLessThan(west.actual.y)
  })
})

/* ---------- 3. 联机：通关由服务器复算确认 ---------- */

function peakGame(cleared: number, challenged: number, records: MatchRecord[] = []): GameState {
  const game = createInitialGame(77)
  game.pve!.peak.cleared = cleared
  game.pve!.peak.challenged = challenged
  game.challengeHistory = records
  return game
}

/** 开一场会被服务器保存开球快照的巅峰对局，并让玩家必胜。 */
function startWinnablePeak(seed = 5): { before: GameState; after: GameState; record: MatchRecord } {
  const game = createInitialGame(seed)
  ensurePve(game)
  game.pve!.peak.cleared = 100
  const ai = buildPeakTeam(101)
  // 把对手削到几乎没有属性，保证玩家赢；阵型与阵容不变。
  for (const player of ai.players) {
    for (const key of Object.keys(player.attrs) as (keyof typeof player.attrs)[]) player.attrs[key] = 1
    player.skills = []
    player.traitId = 'none' as never
  }
  const started = startChallengeAgainstTeam(game, ai, 4242, NOW, 'peak', 101, 'peak-v2-9')
  expect(started.ok).toBe(true)
  const before = structuredClone(game)
  const engine = restoreActiveEngine(game)!
  engine.simulate()
  const record = finishMatch(game, engine, NOW)!
  expect(record.result).toBe('win')
  return { before, after: game, record }
}

describe('联机：服务器复算确认通关', () => {
  it('真实胜利可推进，并由服务器写最高通关与首通奖励', () => {
    const { before, after, record } = startWinnablePeak()
    const fans = before.economy!.fans
    expect(validatePeakSave(before, after)).toBeUndefined()
    expect(after.pve!.peak.cleared).toBe(101)
    expect(after.pve!.peak.challenged).toBe(101)
    expect(after.pve!.peak.claimedStageRewards).toContain(101)
    expect(after.economy!.fans).toBeGreaterThanOrEqual(fans)
    expect(after.challengeHistory.find((item) => item.id === record.id)).toBeDefined()
  })

  it('客户端伪造比分的胜利声明被拒', () => {
    const { before, after, record } = startWinnablePeak()
    const forged = structuredClone(after)
    const target = forged.challengeHistory.find((item) => item.id === record.id)!
    target.score = { home: target.score.home + 2, away: target.score.away }
    expect(validatePeakSave(before, forged)).toContain('服务器复算')
  })

  it('缺少服务器开赛记录（未经过授权对局）的胜利声明被拒', () => {
    const { before, after } = startWinnablePeak()
    delete (before as { activeMatch?: unknown }).activeMatch
    expect(validatePeakSave(before, after)).toContain('服务器')
  })

  it('重复保存与重打同一场只结算一次', () => {
    const { before, after, record } = startWinnablePeak()
    expect(validatePeakSave(before, after)).toBeUndefined()
    const fans = after.economy!.fans
    const claimed = [...after.pve!.peak.claimedStageRewards!]
    // 同一份存档再保存一次：已经结算过，不再复算、不再发奖
    expect(validatePeakSave(after, structuredClone(after))).toBeUndefined()
    expect(after.pve!.peak.cleared).toBe(101)
    expect(after.economy!.fans).toBe(fans)
    expect(after.pve!.peak.claimedStageRewards).toEqual(claimed)
    expect(after.challengeHistory.filter((item) => item.id === record.id)).toHaveLength(1)
  })

  it('同一关重打：胜利不重复推进，只更新最高挑战', () => {
    const { after } = startWinnablePeak()
    const replay = structuredClone(after)
    replay.pve!.peak.challenged = 101
    expect(validatePeakSave(after, replay)).toBeUndefined()
    expect(replay.pve!.peak.cleared).toBe(101)
  })
})

/* ---------- 4. 最高挑战不被旧存档覆盖 ---------- */

describe('最高挑战以服务器为准', () => {
  const active = {
    context: { isLeague: false, mode: 'peak', stage: 201, seed: 1, recordKey: 'peak-v2-1', opponentId: 'peak-201', opponentName: 'x', homeAway: 'home' },
    engineState: {},
    instructions: [],
    lineup: null,
    startedAt: 0,
  } as unknown as NonNullable<GameState['activeMatch']>

  it('服务器最高通关 200、最高挑战 201，旧客户端省略 challenged 时保持 201', () => {
    const before = { ...peakGame(200, 201), activeMatch: structuredClone(active) }
    const incoming = peakGame(200, 0)
    delete (incoming.pve!.peak as { challenged?: number }).challenged
    preservePeakAttempts(before, incoming)
    expect(incoming.pve!.peak.challenged).toBe(201)
  })

  it('客户端上报过高值时按服务器已知的最高值夹回', () => {
    const before = { ...peakGame(200, 201), activeMatch: structuredClone(active) }
    const incoming = peakGame(200, 999)
    preservePeakAttempts(before, incoming)
    expect(incoming.pve!.peak.challenged).toBe(201)
  })

  it('服务器没有对局记录时也沿用已保存的最高挑战', () => {
    const before = peakGame(200, 201)
    const incoming = peakGame(200, 0)
    delete (incoming.pve!.peak as { challenged?: number }).challenged
    preservePeakAttempts(before, incoming)
    expect(incoming.pve!.peak.challenged).toBe(201)
  })
})
