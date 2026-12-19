// Optional synchronous match-flow diagnostics. Observe real pass/shot resolutions, not candidate
// decisions. Do not run concurrently in the same JS context. No RNG or production state is modified.
import { runFast, runPes } from './core.ts'
import type { EngineId, FastMode } from './core.ts'
import type { Fixture } from './fixtures.ts'
import { MatchEngine } from '../../src/game/match/engine.ts'
import { SettlementKernel } from '../../src/game/match/resolution.ts'
import { inBox, progressOf } from '../../src/game/match/pitch.ts'
import type { MatchSide } from '../../src/game/match/types.ts'
import type { MatchState } from '../../src/game/match/types.ts'
import { PesSettlement } from '../../src/game/pes/settle.ts'

type AnyFn = (this: any, ...args: any[]) => any
type Observer = (self: any, args: any[], result: any) => void

export type FlowAction = { kind: 'pass' | 'shot'; side: MatchSide; clock: number; x: number | null; y: number | null }
export type ShotProbe = { side: MatchSide | null; x: number | null; y: number | null; distance: number | null; chance: string | null }

export type FlowMetrics = {
  engine: EngineId
  seed: number
  actions: number
  passes: number
  shots: number
  dribbles: number | null
  possessions: number
  possessionSeconds: number
  secondsPerPossession: number | null
  thirdEntries: number
  boxEntries: number
  shotsPer100Possessions: number | null
  /** box entries leading to a shot / box entries; null when no box entry was observed. */
  boxToShotRatio: number | null
  shotsInBox: number
  passesPerPossession: number | null
  goalsPer100Possessions: number | null
  shotsByDistance: { d0to6: number; d6to12: number; d12to18: number; d18plus: number }
  clearChanceShots: number
  openGoalShots: number
  looseShotBalls: number
  limits: string[]
}

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/** Replace one prototype method; the returned restore function puts the exact original back. */
function instrument(proto: object, name: string, observe: Observer, before = false): () => void {
  const bag = proto as Record<string, unknown>
  const original = bag[name] as AnyFn | undefined
  if (typeof original !== 'function') return () => {}
  const wrapped = function (this: any, ...args: any[]): any {
    if (before) observe(this, args, undefined)
    const result = original.apply(this, args)
    if (!before) observe(this, args, result)
    return result
  }
  bag[name] = wrapped
  return () => {
    if (bag[name] === wrapped) bag[name] = original
  }
}

export function probeFlow(fixture: Fixture, seed: number, engine: EngineId, candidate: FastMode = false): { state: MatchState; flow: FlowMetrics } {
  const actions: FlowAction[] = []
  const shots: ShotProbe[] = []
  const restores: (() => void)[] = []
  let shotOrigin: { x: number; y: number } | null = null
  let fastDribbles = 0
  let rebounds = 0


  const pushAction = (kind: 'pass' | 'shot', side: MatchSide, clock: unknown, x: unknown, y: unknown): void => {
    const c = num(clock)
    if (c !== null && (side === 'home' || side === 'away')) actions.push({ kind, side, clock: c, x: num(x), y: num(y) })
  }

  const played = (() => {
    try {
      restores.push(instrument(SettlementKernel.prototype, 'shotSettlement', (_self, args, result) => {
        const player = args[0] as { side?: MatchSide } | undefined
        const opts = args[3] as { point?: { x?: number; y?: number } } | undefined
        const model = (result as { model?: { distance?: number; chance?: { type?: string } } } | undefined)?.model
        const x = num(opts?.point?.x)
        const y = num(opts?.point?.y)
        shotOrigin = x !== null && y !== null ? { x, y } : null
        shots.push({
          side: player?.side ?? null, x, y,
          distance: num(model?.distance),
          chance: typeof model?.chance?.type === 'string' ? model.chance.type : null,
        })
      }))

      if (engine === 'fast') {
        const proto = MatchEngine.prototype as unknown as object
        restores.push(instrument(proto, 'resolvePass', (self, args) => {
          const carrier = args[2] as { side: MatchSide; x: number; y: number }
          pushAction('pass', carrier.side, (self as { state?: { clock?: number } }).state?.clock, carrier.x, carrier.y)
        }, true))
        restores.push(instrument(proto, 'resolveDribble', () => { fastDribbles++ }))
        restores.push(instrument(proto, 'resolveShot', (self, args) => {
          const shooter = args[0] as { side: MatchSide }
          pushAction('shot', shooter.side, (self as { state?: { clock?: number } }).state?.clock, shotOrigin?.x, shotOrigin?.y)
          if (self.state.ball.rebound) rebounds++
        }))
      } else {
        const proto = PesSettlement.prototype as unknown as object
        restores.push(instrument(proto, 'pass', (self, args) => {
          const m = args[0] as { time?: number } | undefined
          const mp = (self as PesSettlement).gamePlayer(args[1].pid)
          pushAction('pass', mp.side, m?.time, mp.x, mp.y)
        }))
        restores.push(instrument(proto, 'shot', (self, args, result) => {
          const m = args[0] as { time?: number } | undefined
          const mp = (self as PesSettlement).gamePlayer(args[1].pid)
          pushAction('shot', mp.side, m?.time, shotOrigin?.x ?? mp.x, shotOrigin?.y ?? mp.y)
          const verdict = result as { result?: string; hold?: boolean } | undefined
          if (verdict?.result === 'block' || (verdict?.result === 'save' && verdict.hold !== true)) rebounds++
        }))
      }

      return engine === 'pes' ? runPes(fixture, seed) : runFast(fixture, seed, candidate)
    } finally {
      for (let i = restores.length - 1; i >= 0; i--) restores[i]()
    }
  })()

  const state = played.state
  const totals = state.stats
  const passes = totals.home.passes + totals.away.passes
  const shotsTotal = totals.home.shots + totals.away.shots

  if (shots.length !== shotsTotal || actions.filter(a => a.kind === 'shot').length !== shotsTotal) {
    throw new Error('Shot probe disagrees with match totals')
  }
  let possessions = 0
  let possessionSeconds = 0
  let thirdEntries = 0
  let boxEntries = 0
  let entriesWithShot = 0
  let shotThisEntry = false
  for (let i = 0; i < actions.length; i++) {
    const action = actions[i]
    const previous = i > 0 && actions[i - 1].side === action.side ? actions[i - 1] : null
    if (!previous) possessions++
    const third = action.x !== null && progressOf(action.side, action.x) > 2 / 3
    const previousThird = previous !== null && previous.x !== null && progressOf(previous.side, previous.x) > 2 / 3
    if (third && !previousThird) thirdEntries++
    const box = action.x !== null && action.y !== null && inBox(action.side, { x: action.x, y: action.y })
    const previousBox = previous !== null && previous.x !== null && previous.y !== null
      && inBox(previous.side, { x: previous.x, y: previous.y })
    if (box && !previousBox) {
      boxEntries++
      shotThisEntry = false
    }
    if (box && action.kind === 'shot' && !shotThisEntry) {
      entriesWithShot++
      shotThisEntry = true
    }
    if (i + 1 < actions.length) possessionSeconds += Math.max(0, actions[i + 1].clock - action.clock)
  }

  let shotsInBox = 0
  const shotsByDistance = { d0to6: 0, d6to12: 0, d12to18: 0, d18plus: 0 }
  for (const shot of shots) {
    if (shot.side && shot.x !== null && shot.y !== null && inBox(shot.side, { x: shot.x, y: shot.y })) shotsInBox++
    if (shot.distance === null) continue
    if (shot.distance < 6) shotsByDistance.d0to6++
    else if (shot.distance < 12) shotsByDistance.d6to12++
    else if (shot.distance < 18) shotsByDistance.d12to18++
    else shotsByDistance.d18plus++
  }

  const flow: FlowMetrics = {
    engine,
    seed,
    actions: actions.length,
    passes,
    shots: shotsTotal,
    dribbles: engine === 'fast' ? fastDribbles : null,
    possessions,
    possessionSeconds,
    secondsPerPossession: possessions > 0 ? possessionSeconds / possessions : null,
    thirdEntries,
    boxEntries,
    shotsPer100Possessions: possessions > 0 ? (shotsTotal / possessions) * 100 : null,
    boxToShotRatio: boxEntries > 0 ? entriesWithShot / boxEntries : null,
    shotsInBox,
    passesPerPossession: possessions ? passes / possessions : null,
    goalsPer100Possessions: possessions ? (state.score.home + state.score.away) * 100 / possessions : null,
    shotsByDistance,
    clearChanceShots: shots.filter((shot) => shot.chance === 'clear_chance').length,
    openGoalShots: shots.filter((shot) => shot.chance === 'open_goal').length,
    looseShotBalls: rebounds,
    limits: [
      'possession = maximal same-side run of real pass/shot settlement actions; PES carries and loose-ball phases are not sampled',
      'possession time = first action of the run to the next opposing action; first run starts at its first action and the last run has no following action, so total is a lower bound',
      'third entry = action origin with progressOf(side, x) > 2/3 after an action outside the third or a new possession; box entry = inBox(side, origin)',
      'shots/distance/chance come from SettlementKernel.shotSettlement; distance is model.distance in 100x64 match metres',
      'looseShotBalls: fast = new state.ball.rebound object; PES = block or unheld save verdict (loose-rebound proxy), not an identical counter',
      'dribbles: fast resolveDribble calls; null for PES because continuous carry/duel is not an equivalent per-action call',
    ],
  }
  return { state, flow }
}
