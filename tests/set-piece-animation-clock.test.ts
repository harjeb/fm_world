import { afterEach, describe, expect, it, vi } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { teamInputFromLineup } from '../src/game/match/setup.ts'
import { isPesState, PesEngine } from '../src/game/pes/engine.ts'
import { decodeTraceChunk, recordPesTrace } from '../src/game/pes/trace.ts'
import type { ShotRequest, ShotVerdict } from '../src/game/pes/contact.ts'
import type { PesPlayer, PesTeam } from '../src/game/pes/spec.ts'
import { chaseReplayClock, resetReplayPaint } from '../src/ui/pes-pitch.ts'

const game = createInitialGame(884)
const home = teamInputFromLineup(game.roster, game.lineup, { id: 'h', name: 'H', color: '#fff', accent: '#000' })
const make = () => new PesEngine({ seed: 19, home, away: structuredClone(home), knockout: false, durationSeconds: 900 })
const internal = (engine: PesEngine) => engine.game.match as unknown as {
  execShot(player: PesPlayer, pressure: number, request: ShotRequest): void
  decideOnBall(player: PesPlayer): void
  setRestart(type: 'fk' | 'penalty', point: { x: number; y: number }, team: PesTeam): void
}

function launch(kind: 'fk' | 'penalty' | 'open', result: ShotVerdict['result'] = 'goal', hold = true) {
  const engine = make()
  const m = engine.game.match
  m.time = engine.state.clock = 120
  m.phase = 'play'
  m.restart = m.setPiece = null
  for (const p of m.players) {
    p.pos = { x: -20, y: -25 + p.pid * .1 }
    p.target = { ...p.pos }
    p.vel = { x: 0, y: 0 }
    p.decideT = p.noClaim = 1e6
  }
  const shooter = m.teams[0].players.at(-1)!
  shooter.pos = { x: m.spec.HL - (kind === 'penalty' ? 11 : 22), y: 0 }
  shooter.target = { ...shooter.pos }
  const keeper = m.teams[1].players[0]
  keeper.pos = { x: m.spec.HL - 1, y: 0 }
  keeper.target = { ...keeper.pos }
  const blocker = m.teams[1].players[1]
  blocker.pos = { x: shooter.pos.x + 4, y: 0 }
  blocker.target = { ...blocker.pos }
  Object.assign(m.ball, { frozen: false, owner: shooter.pid, meta: null, x: shooter.pos.x, y: 0, z: 0 })
  vi.spyOn(engine.game.settlement, 'shot').mockReturnValue({ result, hold, blocker: result === 'block' ? blocker.pid : -1, xg: .5, meta: {} })
  internal(engine).execShot(shooter, 0, { penalty: kind === 'penalty', freeKick: kind === 'fk', header: false })
  return engine
}

afterEach(() => { vi.restoreAllMocks(); resetReplayPaint(null) })

describe('set-piece animation clock', () => {
  for (const preference of ['pass', 'cross'] as const) {
    it(`also pauses the initial free-kick ${preference} until play resumes`, () => {
      const engine = make()
      const m = engine.game.match
      m.time = engine.state.clock = 120
      const team = m.teams[0]
      team.setPiecePlan = { freeKicks: { preference } }
      internal(engine).setRestart('fk', { x: m.spec.HL - 25, y: 15 }, team)
      const taker = m.players[m.restart!.taker]
      taker.pos = { x: m.restart!.x, y: m.restart!.y }
      m.phase = 'play'
      m.restart = null
      m.setPiece = { type: 'fk', taker: taker.pid, until: m.time + 4 }
      Object.assign(m.ball, { owner: taker.pid, frozen: false, x: taker.pos.x, y: taker.pos.y, meta: null })
      internal(engine).decideOnBall(taker)
      expect(m.ball.meta?.restartAnimation).toBe('fk')
      expect(m.ball.meta?.type).toBe('pass')
      expect(m.clockPaused).toBe(true)
      let frames = 0
      while (m.clockPaused && frames++ < 900) {
        engine.game.step()
        expect(m.time).toBe(120)
      }
      expect(frames).toBeGreaterThan(1)
      expect(frames).toBeLessThan(900)
      expect(m.clockPaused).toBe(false)
      expect(m.ball.meta?.restartAnimation !== 'fk' || m.ball.meta.aerialDone || m.ball.owner >= 0 || m.ball.frozen).toBe(true)
      engine.game.step()
      expect(m.time).toBeGreaterThan(120)
    })
  }

  it('keeps replay animation running at the wall-clock cap without advancing the clock', () => {
    const engine = launch('fk')
    resetReplayPaint(engine)
    const x = engine.game.match.ball.x
    chaseReplayClock(engine, .1, 120, 1)
    expect(engine.game.match.ball.x).not.toBe(x)
    expect(engine.state.clock).toBe(120)
    for (let i = 0; i < 150; i++) chaseReplayClock(engine, .1, 120, 1)
    expect(engine.game.match.clockPaused).toBe(false)
    expect(engine.state.clock).toBe(120)
    chaseReplayClock(engine, .1, 121, 1)
    expect(engine.state.clock).toBeGreaterThan(120)
  })

  for (const kind of ['fk', 'penalty'] as const) {
    for (const result of ['goal', 'save', 'miss', 'block'] as const) {
      it(`pauses ${kind} until ${result} resolves while the ball keeps moving`, () => {
        const engine = launch(kind, result)
        const m = engine.game.match
        const start = m.time
        const x = m.ball.x
        let frames = 0
        while (frames < 600 && !m.ball.frozen && m.ball.owner < 0 && (m.ball.meta?.type === 'shot' || m.ball.meta?.type === 'blocked' && !m.ball.meta.deflected)) {
          engine.game.step()
          expect(m.time).toBe(start)
          expect(engine.state.clock).toBe(start)
          frames++
        }
        expect(frames).toBeGreaterThan(1)
        expect(frames).toBeLessThan(600)
        expect(m.ball.x).not.toBe(x)
        for (let i = 0; i < 1200 && m.time === start; i++) engine.game.step()
        expect(m.time).toBeGreaterThan(start)
      })
    }
  }

  it('does not pause open-play shots or old snapshots without the new rule', () => {
    const open = launch('open')
    open.game.step()
    expect(open.state.clock).toBeGreaterThan(120)
    const legacy = launch('fk').serialize()
    if (!isPesState(legacy)) throw new Error('Missing snapshot')
    delete legacy.pes.snapshot.rules.pauseSetPieceClock
    const restored = PesEngine.restore(legacy)
    restored.game.step()
    expect(restored.state.clock).toBeGreaterThan(120)
  })

  it('restores a paused flight without losing the pause or changing the result', () => {
    const engine = launch('penalty', 'save', false)
    for (let i = 0; i < 4; i++) engine.game.step()
    const restored = PesEngine.restore(JSON.parse(JSON.stringify(engine.serialize())))
    for (let i = 0; i < 120; i++) { engine.game.step(); restored.game.step() }
    expect(restored.serialize()).toEqual(engine.serialize())
    expect(engine.state.clock).toBeGreaterThan(120)
  })

  it('records moving authoritative frames with a frozen match clock', () => {
    const engine = launch('penalty')
    engine.game.match.time = engine.state.clock = 898
    engine.game.match.half = engine.state.half = 2
    const trace = recordPesTrace(engine, 'restart-clock-test')
    const chunk = decodeTraceChunk(trace.rawChunks[0])
    expect(chunk.times[0]).toBe(898)
    expect(chunk.times[1]).toBe(898)
    expect(chunk.ballX[1]).not.toBe(chunk.ballX[0])
    expect(trace.state.finished).toBe(true)
  })

  it('keeps the clock stopped during restart positioning and the pending free-kick wind-up', () => {
    const engine = make()
    const m = engine.game.match
    m.time = engine.state.clock = 120
    internal(engine).setRestart('fk', { x: m.spec.HL - 22, y: 0 }, m.teams[0])
    for (let i = 0; i < 10; i++) { engine.game.step(); expect(m.time).toBe(120) }
    const taker = m.players[m.restart!.taker]
    taker.pos = { x: m.restart!.x, y: m.restart!.y }
    engine.game.step()
    expect(m.setPiece?.type).toBe('fk')
    for (let i = 0; i < 3; i++) { engine.game.step(); expect(m.time).toBe(120) }
  })
})
