import type { TierId, WorldState } from '../game/types.ts'
import { division2ZoneCount, hasDualD1 } from '../game/world.ts'

export type LeagueZoneOptions = { tier?: TierId; dualD1?: boolean; division2Zones?: number }

export function worldLeagueZones(world?: WorldState): Omit<LeagueZoneOptions, 'tier'> {
  return world ? { dualD1: hasDualD1(world), division2Zones: division2ZoneCount(world) } : {}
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

/** 根据当前先锋赛区数量返回 6 席升级杯的入围与资格赛规则说明。 */
function sixSpotEntryRule(zones: number): string {
  if (zones === 4) {
    return '当前 4 个先锋赛区，每区前 4 名（共 16 队）入围：各区第 1、2 名首轮轮空直通小组赛（8 队），各区第 3 名与本区第 4 名踢单场资格赛（4 场，平局加时、仍平点球）决出 4 支晋级队，合计 12 队进小组赛'
  }
  if (zones === 5) {
    return '当前 5 个先锋赛区（共 14 队入围）：各区前 2 名首轮轮空直通小组赛（10 队），5 个赛区第 3 名中成绩最好的 4 队踢 2 场单场资格赛（平局加时、仍平点球）决出 2 支晋级队，合计 12 队进小组赛'
  }
  if (zones === 6) {
    return '当前 6 个先锋赛区，每区前 3 名（共 18 队）入围：各区第 1 名首轮轮空直通小组赛（6 队），各区第 2 名与本区第 3 名踢单场资格赛（6 场，平局加时、仍平点球）决出 6 支晋级队，合计 12 队进小组赛'
  }
  if (zones >= 7 && zones < 12) {
    const pairs = 12 - zones
    return `当前 ${zones} 个先锋赛区：各区第 1 名首轮轮空直通小组赛（${zones} 队），成绩最好的 ${pairs * 2} 支赛区第 2 名踢 ${pairs} 场单场资格赛（平局加时、仍平点球），合计 12 队进小组赛`
  }
  if (zones === 12) {
    return '当前 12 个先锋赛区：各区第 1 名（共 12 队）直接晋级小组赛，无需资格赛'
  }
  if (zones > 12) {
    return `当前 ${zones} 个先锋赛区：各区第 1 名按常规赛成绩入围，必要时先踢资格赛凑齐 12 队进小组赛`
  }
  return '按各先锋赛区最终成绩入围，必要时先踢资格赛凑齐 12 队进小组赛'
}

export function promotionCupFormatSummary(zones: number, spots: number): string {
  if (spots === 6) {
    if (zones === 4) return '4 个先锋赛区前 4（16 队）→ 第 3/4 名资格赛 → 12 强 A/B/C 三组循环 → 跨组附加赛'
    if (zones === 5) return '5 个先锋赛区（14 队）→ 第 3 名资格赛 → 12 强 A/B/C 三组循环 → 跨组附加赛'
    if (zones === 6) return '6 个先锋赛区前 3（18 队）→ 第 2/3 名资格赛 → 12 强 A/B/C 三组循环 → 跨组附加赛'
    if (zones === 12) return '12 个先锋赛区冠军（12 队）→ A/B/C 三组循环 → 跨组附加赛'
    return `${zones} 个先锋赛区入围 → 12 强 A/B/C 三组循环 → 跨组附加赛`
  }
  return `${zones} 个先锋赛区前 3（${zones * 3} 队）→ 第 2/3 名资格赛 → A/B 两组循环 → 小组第 2 附加赛`
}

export function promotionCupRuleDescription(zones: number, spots: number, mode: 'short' | 'preview' | 'live'): string {
  if (spots === 6) {
    const entry = sixSpotEntryRule(zones)
    const stageRule = '12 支晋级队随机分成 A / B / C 三个小组（每组 4 队）踢 3 轮单循环；每组第 1 直接升入精英联赛（3 席），末轮由 3 场跨组附加赛（A2 vs B3、B2 vs C3、C2 vs A3，单场平局先踢加时、仍平点球）再决出 3 席，共 6 队升入精英联赛。'
    if (mode === 'short') {
      return `先锋升级杯（6 席）：${entry}；${stageRule}`
    }
    if (mode === 'preview') {
      return `常规赛 38 轮全部结束后进入 16 小时赛后休整期，升级杯自动排期并采用 2D 正式赛直播与战报（赛前 30 分钟锁阵）：${entry}；${stageRule}`
    }
    return `升级杯在赛后 16 小时休整期内自动开赛（赛前 30 分钟锁阵、2D 直播、完整战报进复盘）：${entry}；${stageRule}`
  }
  const zoneText = zones > 0 ? `当前 ${zones} 个先锋赛区，每区前 3 名（共 ${zones * 3} 队）` : '先锋每个赛区前 3 名'
  if (mode === 'short') {
    return `${zoneText}进入升级杯：各区第 1 轮空，第 2/3 名先踢单场资格赛；出线队与轮空队随机分入 A / B 两组踢单循环，小组第 1 直接升级，两个小组第 2 附加赛决出第 3 个升级名额。`
  }
  if (mode === 'preview') {
    return `常规赛 38 轮全部结束后进入 16 小时赛后休整期，升级杯自动分轮排期并采用 2D 正式赛直播与战报（赛前 30 分钟锁阵）：${zoneText}入围，各区第 1 名首轮轮空，第 2/3 名踢单场资格赛；晋级队与各区第 1 随机分入 A / B 两组踢单循环，小组第 1 直接升级，两个小组第 2 再战单场附加赛决出第 3 个升级名额。`
  }
  return `升级杯在赛后 16 小时休整期内按档期自动开赛（赛前 30 分钟锁阵、2D 直播、完整战报进复盘）：${zoneText}入围，首轮各区第 1 名轮空、第 2/3 名踢资格赛（平局先踢加时、仍平点球）；出线队与轮空队分 A / B 两组踢单循环，各组第 1 直接升入精英联赛，两个小组第 2 踢单场附加赛争夺第 3 个升级名额。`
}
