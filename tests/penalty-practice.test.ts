import { describe, expect, it } from 'vitest'
import { ENVIRONMENT_PRESETS } from '../src/game/penalty/environment.ts'
import {
  AIM_HALF,
  AIM_HEIGHT,
  ballAt,
  band,
  fromKeeperPad,
  GLOVE_Z,
  HALF,
  HEIGHT,
  keeperAt,
  makeShot,
  meter,
  planPenaltyKeeperDive,
  postKeeperPose,
  powerCycle,
  R,
  resolve,
  SPOT,
  STANDARD,
  type Shot,
} from '../src/game/penalty/practice.ts'
const a = STANDARD,
  b = band('push', a),
  aim = { x: 2.8, y: 1.8 },
  base = makeShot('push', false, aim, b.center, a, 42)
describe('3D penalty practice', () => {
  it('green hits the intended spot, but excess power can clear the bar', () => {
    expect(base.target).toEqual(aim)
    expect(base.zone).toBe('合适')
    expect(ballAt(base, 0)).toEqual({ x: 0, y: R, z: SPOT })
    expect(ballAt(base, base.time)).toEqual({ ...aim, z: 0 })
    const over = makeShot('push', false, aim, 1, a, 42),
      under = makeShot('push', false, aim, 0, a, 42)
    expect(over.target.y).toBeGreaterThan(HEIGHT)
    expect(over.time).toBeLessThan(base.time)
    expect(under.time).toBeGreaterThan(base.time)
    expect(under.zone).toBe('欠力')
  })
  it('uses visible differences between kicks and players', () => {
    const expert = { ...a, shooting: 1, strength: 1, composure: 1 }
    expect(band('drive', expert).center).toBeGreaterThan(band('drive', a).center)
    expect(band('push', expert).green).toBeGreaterThan(b.green)
    expect(band('push', expert).yellow).toBeGreaterThan(b.yellow)
    expect(band('push', expert).cycle).toBeGreaterThan(b.cycle)
    expect(band('chip', a).center).toBeLessThan(band('push', a).center)
    expect(band('push', a).center).toBeGreaterThan(0.68)
    expect(band('snap', a).center).toBeGreaterThan(band('push', a).center)
    expect(band('drive', a).center).toBeGreaterThan(band('snap', a).center)
    expect(band('drive', expert).center + band('drive', expert).green).toBeLessThan(1)
    expect(powerCycle(1)).toBeGreaterThan(powerCycle(0.5))
    expect(powerCycle(0.5)).toBeGreaterThan(powerCycle(0))
    expect(powerCycle(0.55)).toBeLessThan(1.5)
    expect([0, b.cycle / 2, b.cycle].map((t) => meter(t, b.cycle))).toEqual([0, 1, 0])
    const snap = makeShot('snap', true, aim, band('snap', a).center, a, 42),
      straight = { ...snap, curve: 0 }
    expect(ballAt(snap, snap.time / 2).x).toBeLessThan(ballAt(straight, snap.time / 2).x)
  })
  it('maps keeper screen-right/up to world-left/up and ignores swipe length', () => {
    expect(fromKeeperPad(3, 4)).toEqual({ x: -0.6, y: 0.8 })
    expect(fromKeeperPad(6, 8)).toEqual(fromKeeperPad(3, 4))
    const dive = { at: 0, dir: fromKeeperPad(-1, 0) }
    expect(keeperAt(dive, { ...a, reflexes: 1 }, 0.1).body.x).toBeGreaterThan(
      keeperAt(dive, { ...a, reflexes: 0 }, 0.1).body.x,
    )
    expect(keeperAt(dive, { ...a, acceleration: 1 }, 0.3).body.x).toBeGreaterThan(
      keeperAt(dive, { ...a, acceleration: 0 }, 0.3).body.x,
    )
  })
  it('resolves the hand before the line and never rescues a wrong or late dive', () => {
    const s: Shot = { ...base, arc: 0, time: 0.5, target: { x: 3, y: 1.25 } },
      at = s.time * (1 - GLOVE_Z / SPOT),
      dir = fromKeeperPad(-1, 0)
    const t = at - (0.19 - 0.13 * a.reflexes) - (ballAt(s, at).x - 0.41) / (4.3 + 2.8 * a.acceleration)
    expect(resolve(s, { at: t, dir }, a)).toEqual({ result: '抱住', at })
    expect(resolve(s, { at: at + 0.01, dir }, a).result).toBe('进球')
    expect(resolve(s, { at: t, dir: fromKeeperPad(1, 0) }, a).result).toBe('进球')
  })
  it('handling affects a grazing glove, not just direction', () => {
    const u = 1 - GLOVE_Z / SPOT,
      s = { ...base, arc: 0, target: { x: (0.41 + 0.27) / u, y: R + (1.21 - R) / u } }
    expect(resolve(s, null, { ...a, handling: 0 }).result).toBe('碰到仍进')
    expect(resolve(s, null, { ...a, handling: 1 }).result).toBe('挡出')
  })
  it('separates clear, frame and outside shots on both axes', () => {
    for (const [x, y, result] of [
      [HALF - 0.3, 1, '进球'],
      [-HALF, 1, '击中门框'],
      [2, HEIGHT, '击中门框'],
      [2, HEIGHT + 0.5, '偏出'],
    ] as const)
      expect(resolve({ ...base, target: { x, y } }, null, a).result).toBe(result)
  })
  it('replays from inputs without depending on drawing cadence', () => {
    const play = (fps: number) => {
      const s = makeShot('push', false, aim, 0.72, a, 999)
      for (let t = 0; t < s.time; t += 1 / fps) ballAt(s, t)
      return [ballAt(s, s.time), resolve(s, null, a)]
    }
    expect(play(15)).toEqual(play(120))
  })
  it('punishes weak scuffed or over-hit power and lets AI keeper cleanly catch slow rollers', () => {
    // Weak under-powered kicks collapse low and are reliably caught ('抱住') by the AI keeper
    for (const pwr of [0.05, 0.22, 0.42]) {
      for (const ax of [-2.4, 0, 2.4]) {
        const weak = makeShot('push', false, { x: ax, y: 1.6 }, pwr, a, 123)
        expect(weak.zone).toBe('欠力')
        const dive = planPenaltyKeeperDive(weak, 'push', a, () => 0.5)
        const out = resolve(weak, dive, a)
        expect(out.result).toBe('抱住')
      }
    }
    // Slamming max over-power skies over the crossbar even when aiming low
    const skyDrive = makeShot('drive', false, { x: 1.2, y: 0.45 }, 1, a, 77)
    expect(skyDrive.zone).toBe('过力')
    expect(skyDrive.target.y).toBeGreaterThan(HEIGHT + 0.2)
    expect(resolve(skyDrive, null, a).result).toBe('偏出')

    // Well-placed Green corner shot beats the keeper even when keeper reads the right side
    const greenCorner = makeShot('drive', false, { x: 3.05, y: 1.9 }, band('drive', a).center, a, 88)
    expect(greenCorner.zone).toBe('合适')
    const rightRead = planPenaltyKeeperDive(greenCorner, 'drive', a, () => 0.1)
    expect(resolve(greenCorner, rightRead, a).result).toBe('进球')
  })
  it('brings a diving goalkeeper smoothly down onto the turf after outcome instead of floating', () => {
    const dive = { at: 0, dir: fromKeeperPad(-1, 0.45) }
    const midAir = postKeeperPose(dive, a, 0.48, 0, false)
    const landed = postKeeperPose(dive, a, 0.48, 0.85, false)
    expect(midAir.body.y).toBeGreaterThan(0.9)
    expect(midAir.landed).toBe(0)
    expect(landed.body.y).toBeCloseTo(0.26, 1)
    expect(landed.landed).toBe(1)
  })
  it('allows aiming outside the goalframe so crosswind drift can bend shots back inside', () => {
    expect(AIM_HALF).toBeGreaterThan(HALF)
    expect(AIM_HEIGHT).toBeGreaterThan(HEIGHT)
    // Aiming inside left half without compensating blows wide in 16m/s East gale
    const uncompensated = makeShot('push', false, { x: -2.0, y: 1.2 }, band('push', a, ENVIRONMENT_PRESETS.gale).center, a, 7, ENVIRONMENT_PRESETS.gale)
    expect(resolve(uncompensated, null, a, { keeperless: true }).result).toBe('偏出')
    // Aiming outside right goalpost misses in calm weather, but bends cleanly back into goal in East gale
    const outsideAim = { x: HALF + 1.0, y: 1.2 }
    const calm = makeShot('push', false, outsideAim, band('push', a).center, a, 7, ENVIRONMENT_PRESETS.standard)
    expect(resolve(calm, null, a, { keeperless: true }).result).toBe('偏出')
    const gale = makeShot('push', false, outsideAim, band('push', a, ENVIRONMENT_PRESETS.gale).center, a, 7, ENVIRONMENT_PRESETS.gale)
    expect(gale.target.x).toBeLessThan(HALF - 0.5)
    expect(resolve(gale, null, a, { keeperless: true }).result).toBe('进球')
  })
})
