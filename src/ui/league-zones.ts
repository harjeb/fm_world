import type { TierId, WorldState } from '../game/types.ts'
import { hasDualD1 } from '../game/world.ts'

export type LeagueZoneOptions = { tier?: TierId; dualD1?: boolean; division2Zones?: number }

export function worldLeagueZones(world?: WorldState): Omit<LeagueZoneOptions, 'tier'> {
  return world ? { dualD1: hasDualD1(world), division2Zones: world.divisions.filter(div => div.tier === 'division2').length } : {}
}

export function directPromotionRanks(dualD1 = false): number {
  return dualD1 ? 1 : 3
}

/** 先锋排名在这些区间内具备升级杯资格，或需和其他区同名次竞争。 */
export function promotionCupRankLimit(zones = 2): number {
  if (zones === 4) return 4
  if (zones >= 12) return 1
  if (zones >= 7) return 2
  return 3
}

export function promotionCupZoneLabel(zones = 2): string {
  const count = promotionCupRankLimit(zones)
  const rank = count === 1 ? '第 1' : `前 ${count}`
  if (zones === 5 || (zones >= 7 && zones < 12) || zones > 24) return `升级杯候选区（${rank}，部分席位跨区比较）`
  return `升级杯区（${rank}）`
}
