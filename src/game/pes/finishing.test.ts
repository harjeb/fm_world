import { describe, expect, it } from 'vitest'
import { baselineTeams } from './baseline.ts'
import { PesGame } from './game.ts'
import type { PesPlayer } from './spec.ts'

const setup = (dir: 1 | -1 = 1) => {
  const { home, away } = baselineTeams(1)
  const game = new PesGame({ seed: 7001, home, away, offside: true, noInjuries: true })
  const match = game.match
  const [team, opp] = match.teams
  team.dir = dir
  opp.dir = dir === 1 ? -1 : 1
  for (const q of team.players) q.pos = { x: dir * (-45 + q.pid % 2), y: -30 + q.pid % 9 * 6 }
  for (const q of opp.players) q.pos = { x: dir * (-4 - q.pid % 5 * 2), y: 24 + q.pid % 5 }
  opp.players[0].pos = { x: dir * 50.7, y: 0 }
  const shooter = team.players.find((q) => q.role === 'ST')!
  const receiver = team.players.find((q) => q.role === 'CM')!
  match.phase = 'play'
  match.setPiece = null
  match.restart = null
  const place = (sx: number, sy: number, rx: number, ry: number, dx?: number, dy = 0) => {
    shooter.pos = { x: dir * sx, y: sy }
    receiver.pos = { x: dir * rx, y: ry }
    if (dx !== undefined) opp.players[1].pos = { x: dir * dx, y: dy }
    Object.assign(match.ball, { ...shooter.pos, owner: shooter.pid, frozen: false })
  }
  return { game, place, shooter, receiver }
}

function decide(game: PesGame, pid: number) {
  const m = game.match
  ;(m as unknown as { decideOnBall(p: PesPlayer): void }).decideOnBall(m.players[pid])
  return m.ball.meta
}

describe('门前终结优先', () => {
  it.each([1, -1] as const)('中路被挡但一侧有射门线路时，直接射门而不是回传（方向 %i）', (dir) => {
    const { game, place, shooter } = setup(dir)
    place(41, 0, 32, -8, 49.5, -0.25)
    expect(game.match.rules.directFinishing).toBe(true)
    const legacy = JSON.parse(JSON.stringify(game.serialize()))
    delete legacy.rules.directFinishing
    expect(decide(PesGame.restore(legacy), shooter.pid)?.type).toBe('pass')
    const saved = PesGame.restore(JSON.parse(JSON.stringify(game.serialize())))
    expect(decide(saved, shooter.pid)?.type).toBe('shot')
    expect(decide(game, shooter.pid)).toEqual(saved.match.ball.meta)
  })

  it('线路封住但无人贴身时，优先自己调整而非立即做保险回传', () => {
    const { game, place, shooter } = setup()
    place(40, 0, 31, -8, 42)
    const old = PesGame.restore(game.serialize())
    delete old.match.rules.directFinishing
    expect(decide(old, shooter.pid)?.type).toBe('pass')
    expect(decide(game, shooter.pid)).toBeNull()
    expect(game.match.ball.owner).toBe(shooter.pid)
    expect(shooter.mode).toBe('carry')
  })

  it('射门被封且遭遇多人贴身时，仍可回传给接应队友', () => {
    const { game, place, shooter, receiver } = setup()
    place(40, 0, 31, -8, 41)
    const { players } = game.match.teams[1]
    players[2].pos = { x: 40, y: 1.2 }
    players[3].pos = { x: 40, y: -1.2 }
    expect(decide(game, shooter.pid)).toMatchObject({ type: 'pass', intended: receiver.pid })
  })

  it('队友有明显更好的终结机会时仍可分球', () => {
    const { game, place, shooter, receiver } = setup()
    place(44, 9, 41, 0, 47, 6)
    expect(decide(game, shooter.pid)).toMatchObject({ type: 'pass', intended: receiver.pid })
  })

  it.each([
    { name: '小角度', pos: [47, 16, 38, 8] as const },
    { name: '门前范围之外', pos: [27, 3, 20, -5, 30, 3] as const },
  ])('$name 不强制起脚，也不改变原动作的结算', ({ pos }) => {
    const { game, place, shooter } = setup()
    place(pos[0], pos[1], pos[2], pos[3], pos[4], pos[5])
    const legacy = PesGame.restore(game.serialize())
    delete legacy.match.rules.directFinishing
    expect(decide(game, shooter.pid)?.type).toBe('pass')
    decide(legacy, shooter.pid)
    expect(game.match.ball).toEqual(legacy.match.ball)
  })
})
