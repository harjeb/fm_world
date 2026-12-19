import { recordStyleImprintAction, styleImprintTier, type StyleImprintId } from '../style-imprint.ts'
import { dirOf, distance, goalXOf, inBox, progressOf } from './pitch.ts'
import { GOAL_Y } from './team.ts'
import type { MatchPlayerState as Player, PitchPoint as Point } from './types.ts'

// All coordinates are game metres; callers convert their clocks to 900-second units.
export type PlayWindow = { owner: string; at: number; id: StyleImprintId }
export type RunTrace = { owner: string; x: number; y: number; at: number; lastX?: number; leftAt?: number; counted?: boolean }
export type Delivery = {
  passer?: StyleImprintId
  runner?: StyleImprintId
  nearRunners?: string[]
  farStart?: true
  sideY?: number
  fromX?: number
}
export const corridor = (y: number) => Math.abs(y - GOAL_Y) >= 16
export const ownBox = (p: Player, at: Point) => inBox(p.side === 'home' ? 'away' : 'home', at)
const forward = (p: Player, a: Point, b: Point) => (b.x - a.x) * dirOf(p.side)
const sameWing = (a: number, b: number) => (a - GOAL_Y) * (b - GOAL_Y) > 0
export function active(p: Player, id: StyleImprintId) {
  return (
    p.onPitch &&
    p.styleImprint?.id === id &&
    (p.position === 'GK') === (id === 'claim-cross' || id === 'quick-release' || id === 'seal-angle')
  )
}
export function rating(p: Player) {
  const tier = styleImprintTier(p.styleImprint?.xp ?? 0)
  return tier === 'rainbow' ? 5.5 : tier === 'gold' ? 4.5 : 0
}
export function count(p: Player, id: StyleImprintId | undefined) {
  if (id && active(p, id)) recordStyleImprintAction(p.stats, id)
}
export function windowFor(p: Player, id: StyleImprintId, at: number): PlayWindow | undefined {
  return active(p, id) ? { owner: p.id, id, at } : undefined
}
const recent = (at: number, now: number, max: number) => now >= at && now - at <= max + 1e-6

const motionRoutes = new Set<StyleImprintId>(['inside-strong-foot','touchline-carry','overlap-outside','blindside-arrival','drop-and-release','chase-behind'])
export const tracksMovement = (id?:StyleImprintId) => !!id && motionRoutes.has(id)

/** Track only an already chosen movement. Never choose a run or alter a defender's marking. */
export function movement(
  p: Player,
  pos: Point,
  target: Point,
  owner: { id: string; side: Player['side']; x: number; y: number } | undefined,
  now: number,
  sprint: boolean,
  run: boolean,
  lineX: number,
  chaseKey?: string,
  hasAdvancedMate = owner && forward(p,pos,owner)>0,
) {
  const id = p.styleImprint?.id
  if (!id || !active(p, id)) return 0
  let r = p.imprintRun
  const start = (key: string) => (p.imprintRun = { owner: key, x: pos.x, y: pos.y, at: now })
  if (id === 'chase-behind') {
    if (!chaseKey || forward(p, pos, target) >= 0) {
      delete p.imprintRun
      return 0
    }
    if (r?.owner !== chaseKey) r = start(chaseKey)
    return recent(r.at, now, 3) ? rating(p) : 0
  }
  if (!owner || owner.side !== p.side || owner.id !== r?.owner) {
    delete p.imprintRun
    r = undefined
  }
  if (!owner || owner.side !== p.side) return 0
  if (id === 'inside-strong-foot' && owner.id === p.id) {
    if (corridor(pos.y)) {
      if (!r || r.leftAt !== undefined) r = start(owner.id)
      else if (Math.abs(pos.y - GOAL_Y) > Math.abs(r.y - GOAL_Y)) r.y = pos.y
    } else if (r && r.leftAt === undefined) r.leftAt = now
  } else if (id === 'touchline-carry' && owner.id === p.id) {
    if (
      !sprint ||
      Math.abs(pos.y - target.y) > forward(p, pos, target) ||
      (r?.lastX !== undefined && (pos.x - r.lastX) * dirOf(p.side) < -0.001) ||
      !corridor(pos.y) ||
      !corridor(target.y) ||
      forward(p, pos, target) <= 0 ||
      !sameWing(pos.y, target.y)
    ) {
      delete p.imprintRun
      return 0
    }
    r ??= start(owner.id)
    r.lastX = pos.x
    if (!r.counted && forward(p, r, pos) >= 12) {
      count(p, id)
      r.counted = true
    }
    return rating(p)
  } else if (owner.id !== p.id) {
    if (id === 'drop-and-release') {
      if (!r && Math.abs(lineX - pos.x) <= 5 && forward(p, pos, target) < 0) start(owner.id)
    } else if (id === 'overlap-outside' || id === 'blindside-arrival') {
      const outside=sameWing(owner.y,target.y) && corridor(target.y) && Math.abs(target.y-GOAL_Y)>Math.abs(owner.y-GOAL_Y)
      const blindside=inBox(p.side,target) && (owner.y-GOAL_Y)*(target.y-GOAL_Y)<0
      if (!run || forward(p, pos, target) <= 0 || !(id==='overlap-outside'?outside:blindside)) {
        delete p.imprintRun
        return 0
      }
      if (
        !r &&
        (id === 'overlap-outside' ? forward(p,pos,owner)>0 : hasAdvancedMate && !inBox(p.side,pos) && Math.abs(pos.y-target.y)>1)
      )
        r = start(owner.id)
      if (r && recent(r.at, now, 3)) return rating(p)
    }
  }
  return 0
}

export function isBylineCutback(p: Player, from: Point, to: Point): boolean {
  return progressOf(p.side, from.x) >= 0.92 && corridor(from.y) && forward(p, from, to) < 0 &&
    inBox(p.side, to) && distance(to, { x: goalXOf(p.side) - 11 * dirOf(p.side), y: GOAL_Y }) <= 8
}

export function delivery(
  p: Player,
  q: Player,
  from: Point,
  to: Point,
  kind: string | undefined,
  ground: boolean,
  running: boolean,
  now: number,
  w?: PlayWindow,
): Delivery | undefined {
  if (p.side !== q.side || p === q) return
  const result: Delivery = {}
  const id = p.styleImprint?.id,
    progress = progressOf(p.side, from.x),
    gx = goalXOf(p.side),
    dx = forward(p, from, to)
  if (id && active(p, id)) {
    if (id === 'quick-release' || id === 'drop-and-release' || id === 'layoff-wall') {
      if (
        w?.owner === p.id &&
        w.id === id &&
        recent(w.at, now, id === 'quick-release' ? 4 : 3) &&
        (id === 'quick-release' ? dx > 0 : id === 'drop-and-release' ? running && dx > 0 : kind === 'short' && dx < 0)
      )
        result.passer = id
    } else if (id === 'byline-cutback' && ground && isBylineCutback(p, from, to))
      result.passer = id
    else if (id === 'final-through' && ground && kind === 'through' && progress >= 2 / 3 && running && dx > 0 && inBox(p.side, to))
      result.passer = id
    else if (
      id === 'early-far-cross' &&
      kind === 'cross' &&
      progress >= 2 / 3 &&
      progress < 0.92 &&
      corridor(from.y) &&
      (to.y - GOAL_Y) * (from.y - GOAL_Y) < 0 &&
      inBox(p.side, to) &&
      distance(to, { x: gx, y: GOAL_Y }) <= 12
    )
      result.passer = id
  }
  const r = q.imprintRun,
    rid = q.styleImprint?.id
  if (
    r?.owner === p.id &&
    rid &&
    active(q, rid) &&
    (rid === 'overlap-outside' || rid === 'blindside-arrival' || rid === 'drop-and-release')
  )
    result.runner = rid
  if (active(q, 'near-post-run') && kind === 'cross' && corridor(from.y) && distance(q, { x: gx, y: GOAL_Y }) > 12)
    result.farStart = true
  if (result.runner || result.farStart || result.passer === 'early-far-cross') {
    result.sideY = from.y
    result.fromX = from.x
  }
  return result.passer || result.runner || result.farStart ? result : undefined
}
export function receiveRun(q: Player, p: Player, d: Delivery | undefined, at: Point, trace: RunTrace | undefined): boolean {
  const id = d?.runner
  if (!d || !id || !active(q, id) || trace?.owner !== p.id) return false
  if (id === 'drop-and-release') return forward(q, trace, at) <= -4
  if(d.fromX===undefined || d.sideY===undefined)return false
  if (
    (id === 'overlap-outside' && forward(q, { x: d.fromX, y:d.sideY }, at) > 0 && corridor(at.y) && sameWing(d.sideY, at.y)) ||
    (id === 'blindside-arrival' && inBox(q.side, at) && (d.sideY - GOAL_Y) * (at.y - GOAL_Y) < 0)
  )
    count(q, id)
  return false
}
/** Credits require the intended receiver's actual location, not merely a valid aim. */
export function completeDelivery(p: Player, q: Player, d: Delivery | undefined, at: Point) {
  const id = d?.passer
  if (!id || p.side !== q.side || !q.onPitch) return
  if (id === 'final-through' || id === 'byline-cutback' || id === 'early-far-cross') {
    if (!inBox(q.side, at)) return
    if (
      id === 'early-far-cross' &&
      ((d.sideY! - GOAL_Y) * (at.y - GOAL_Y) >= 0 || distance(at, { x: goalXOf(q.side), y: GOAL_Y }) > 12)
    )
      return
  }
  count(p, id)
}
export function crossRunners(players: Player[], p: Player, from: Point, existing?: Delivery): Delivery | undefined {
  if (!corridor(from.y)) return existing
  const runners = players.filter((q) => q !== p && active(q, 'near-post-run') && distance(q, { x: goalXOf(p.side), y: GOAL_Y }) > 12)
  return runners.length ? { ...existing, nearRunners: runners.map((q) => q.id), sideY: from.y } : existing
}
export function nearPost(q: Player, d: Delivery | undefined, at: Point) {
  return (
    !!d &&
    (d.nearRunners ? d.nearRunners.includes(q.id) : !!d.farStart) &&
    active(q, 'near-post-run') &&
    sameWing(d.sideY!, at.y) &&
    inBox(q.side, at) &&
    distance(at, { x: goalXOf(q.side), y: GOAL_Y }) <= 9
  )
}
export function insideShot(p: Player, pos: Point, now: number) {
  const r = p.imprintRun
  return (
    active(p, 'inside-strong-foot') &&
    r?.owner === p.id &&
    r.leftAt !== undefined &&
    recent(r.leftAt, now, 4) &&
    Math.abs(r.y - GOAL_Y) - Math.abs(pos.y - GOAL_Y) >= 5
  )
}
export function carryRecovery(loss: number, bonus: number) {
  return Math.min(0.03, Math.max(0, loss) * (bonus === 5.5 ? 0.2 : bonus === 4.5 ? 0.15 : 0))
}
export function aerialRoute(
  p: Player,
  point: Point,
  cross: boolean,
  diagonal: boolean,
  otherHigh = false,
): StyleImprintId | undefined {
  if (!ownBox(p, point)) return
  if (active(p, 'claim-cross') && (cross || (diagonal && rating(p) === 5.5))) return 'claim-cross'
  if (active(p, 'clear-the-air') && (cross || diagonal || otherHigh)) return 'clear-the-air'
}
export function shotRoute(p: Player, w: PlayWindow | undefined, now: number, inside: boolean, near: boolean, foot?: string) {
  if (inside && active(p, 'inside-strong-foot') && foot && (p.foot === 'B' || (p.foot === 'L' ? 'left' : 'right') === foot))
    return 'inside-strong-foot'
  if (near && active(p, 'near-post-run')) return 'near-post-run'
  if (w?.owner === p.id && w.id === 'box-rebound' && active(p, w.id) && recent(w.at, now, 4) && inBox(p.side, p)) return w.id
}
