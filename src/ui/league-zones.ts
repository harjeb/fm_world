import { promotionCupQualifiers, scheduledPostseasonCupDates } from '../game/season-cups.ts'
import type { TierId, WorldState } from '../game/types.ts'
import { division2ZoneCount, hasDualD1 } from '../game/world.ts'
import { kickoffTimeLabel } from './format.ts'

export type PostseasonScheduleSlot = { label: string; at: number }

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

/** 将多场开球时间戳压缩为简洁的北京时间序列（同日只保留一次 MM/DD）。 */
export function formatCompactKickoffTimes(dates: readonly number[]): string {
  let prevDay = ''
  return dates
    .map((at) => {
      const full = kickoffTimeLabel(at).trim()
      const [day, time] = full.split(/\s+/)
      if (!day || !time) return full
      if (day === prevDay) return time
      prevDay = day
      return `${day} ${time}`
    })
    .join(' / ')
}

/** 获取升级杯或精英升级附加赛在赛后 16 小时休整期内的开球时刻与文案。 */
export function postseasonScheduleInfo(world: WorldState, cupId: 'promotion' | 'd1-promotion'): {
  slots: PostseasonScheduleSlot[]
  text: string
} {
  const dates = scheduledPostseasonCupDates(world, cupId)
  if (!dates.length) return { slots: [], text: '' }
  if (cupId === 'd1-promotion') {
    const slots = dates.map((at, idx) => ({ label: idx === 0 ? '首回合' : '次回合', at }))
    return {
      slots,
      text: slots.map((slot) => `${slot.label} ${kickoffTimeLabel(slot.at)}`).join('、'),
    }
  }
  const existing = world.seasonCups?.seasonIndex === world.seasonIndex
    ? world.seasonCups.cups.find((cup) => cup.id === 'promotion')
    : undefined
  const hasQualifier = existing ? existing.rounds[0]?.stage !== 'group' : promotionCupQualifiers(world).qualifierPairs.length > 0
  const slots = dates.map((at, idx) => ({
    label: hasQualifier && idx === 0
      ? '资格赛'
      : idx === dates.length - 1
        ? '升级附加赛'
        : `小组赛第 ${idx + (hasQualifier ? 0 : 1)} 轮`,
    at,
  }))
  return { slots, text: formatCompactKickoffTimes(dates) }
}

function promotionCupCadenceText(zones: number, spots: number): string {
  if (spots === 6) {
    if (zones === 12) return '第 38 轮开球后第 8 小时起在赛后 16 小时休整期内分 4 轮均分开赛（换季前 4 小时收官）'
    return '第 38 轮开球后第 8 小时起在赛后 16 小时休整期内每 2 小时一轮（共 5 轮：休整期第 4 / 6 / 8 / 10 / 12 小时，换季前 4 小时收官）'
  }
  if (zones === 2) return '第 38 轮开球后第 8、12、16 小时在赛后 16 小时休整期内开赛（共 3 轮，换季前 4 小时收官）'
  if (zones < 2) return '在常规赛后 16 小时休整期内开赛（换季前 4 小时收官）'
  return '第 38 轮开球后第 8 小时起在赛后 16 小时休整期内每 2 小时一轮（共 5 轮：休整期第 4 / 6 / 8 / 10 / 12 小时，换季前 4 小时收官）'
}

export function d1PromotionRuleDescription(world?: WorldState, mode: 'short' | 'preview' | 'live' = 'short'): string {
  const scheduleText = world ? postseasonScheduleInfo(world, 'd1-promotion').text : ''
  const schedulePart = scheduleText
    ? `${mode === 'live' ? '本季赛程' : '本季预计'}：${scheduleText}，`
    : ''
  if (mode === 'short') {
    return `精英联赛各区第 1 名直升冠军联赛；两区第 2 名进行主客场两回合附加赛（常规赛成绩较优者次回合主场），第 38 轮开球后第 8 小时踢首回合、第 16 小时（换季前 4 小时）踢次回合（${schedulePart}每场赛前 30 分钟锁阵），总比分胜者升入冠军联赛。`
  }
  return `常规赛 38 轮全部结束后进入 16 小时赛后休整期，精英联赛群英区第 2 名与豪强区第 2 名进行主客场两回合 2D 正式赛直播（默认第 38 轮开球后第 8 小时首回合、第 16 小时即换季前 4 小时次回合；${schedulePart}若常规赛后延迟恢复导致距首回合不足 40 分钟则顺延至休整结束前 1 小时内均分排期；每场赛前 30 分钟锁阵，消耗体能并独立计算本项赛事红黄牌停赛；不发放金币与奖杯属性上限）：按两队常规赛积分、净胜球、进球确定主客场顺序，成绩较优者先客后主（享有次回合主场优势）。首回合允许平局；次回合按两回合总比分决胜（不计客场进球优势），总比分战平则踢 30 分钟加时赛，仍平踢点球大战，最终胜者升入冠军联赛。`
}

export function promotionCupRuleDescription(zones: number, spots: number, mode: 'short' | 'preview' | 'live', scheduleText = ''): string {
  const cadence = promotionCupCadenceText(zones, spots)
  const scheduleTag = scheduleText ? `${mode === 'live' ? '本季赛程' : '本季预计'}：${scheduleText}` : ''
  const timingSummary = scheduleTag ? `${cadence}，${scheduleTag}` : cadence
  const delayNote = '若常规赛后延迟恢复导致距首轮不足 40 分钟则顺延至休整结束前 1 小时内均分排期'
  if (spots === 6) {
    const entry = sixSpotEntryRule(zones)
    const stageRule = '12 支晋级队随机分成 A / B / C 三个小组（每组 4 队）踢 3 轮单循环；每组第 1 直接升入精英联赛（3 席），末轮由 3 场跨组附加赛（A2 vs B3、B2 vs C3、C2 vs A3，单场平局先踢加时、仍平点球）再决出 3 席，共 6 队升入精英联赛。'
    if (mode === 'short') {
      return `先锋升级杯（6 席）：${entry}；${stageRule}（开赛时间：${timingSummary}，每场赛前 30 分钟锁阵）`
    }
    if (mode === 'preview') {
      return `${timingSummary}（赛前 30 分钟锁阵、2D 正式赛直播与完整战报；${delayNote}）：${entry}；${stageRule}`
    }
    return `升级杯于${timingSummary}（赛前 30 分钟锁阵、2D 直播、完整战报进复盘）：${entry}；${stageRule}`
  }
  const zoneText = zones > 0 ? `当前 ${zones} 个先锋赛区，每区前 3 名（共 ${zones * 3} 队）` : '先锋每个赛区前 3 名'
  if (mode === 'short') {
    return `${zoneText}进入升级杯：各区第 1 轮空，第 2/3 名先踢单场资格赛；出线队与轮空队随机分入 A / B 两组踢单循环，小组第 1 直接升级，两个小组第 2 附加赛决出第 3 个升级名额。（开赛时间：${timingSummary}，每场赛前 30 分钟锁阵）`
  }
  if (mode === 'preview') {
    return `${timingSummary}（赛前 30 分钟锁阵、2D 正式赛直播与完整战报；${delayNote}）：${zoneText}入围，各区第 1 名首轮轮空，第 2/3 名踢单场资格赛；晋级队与各区第 1 随机分入 A / B 两组踢单循环，小组第 1 直接升级，两个小组第 2 再战单场附加赛决出第 3 个升级名额。`
  }
  return `升级杯于${timingSummary}（赛前 30 分钟锁阵、2D 直播、完整战报进复盘）：${zoneText}入围，首轮各区第 1 名轮空、第 2/3 名踢资格赛（平局先踢加时、仍平点球）；出线队与轮空队分 A / B 两组踢单循环，各组第 1 直接升入精英联赛，两个小组第 2 踢单场附加赛争夺第 3 个升级名额。`
}
