import type { ChatAttachment } from '../src/game/chat.ts'
import { FORMATIONS } from '../src/game/data/formations.ts'
import { ROLES } from '../src/game/data/roles.ts'
import { isMatchPlanId } from '../src/game/pes/match-plan.ts'
import { isStyleId, tryValidateInstructions } from '../src/game/pes/tactics.ts'

const finite = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null
const pair = (value: unknown): (number | null)[] | undefined => Array.isArray(value) && value.length === 2 ? value.map(finite) : undefined

/** 只取玩家主动分享的已公开数值和受控枚举；不传名字、账号、存档、自由文本。 */
export function assistantShareDetails(share?: ChatAttachment): object | undefined {
  if (!share) return undefined
  if (share.kind === 'performance') return {
    kind: 'performance', period: share.period, competition: share.competition, seasonIndex: finite(share.seasonIndex), isGk: share.isGk,
    totals: Object.fromEntries(['appearances', 'minutes', 'wins', 'resultsKnown', 'goals', 'assists', 'shots', 'shotsOnTarget', 'xg', 'chancesCreated', 'xa', 'passes', 'passesCompleted', 'tackles', 'interceptions', 'saves', 'goalsConceded', 'cleanSheets', 'claims', 'xgConceded', 'rating'].map(key => [key, finite(share.totals[key as keyof typeof share.totals])])),
    coverage: Object.fromEntries(Object.entries(share.totals.coverage).map(([key, value]) => [key, finite(value)])),
  }
  if (share.kind === 'match') return {
    kind: 'match', score: { home: finite(share.score.home), away: finite(share.score.away) },
    ...(share.shootout ? { shootout: { home: finite(share.shootout.home), away: finite(share.shootout.away) } } : {}),
    possession: pair(share.stats.possession), shots: pair(share.stats.shots),
    shotsOnTarget: pair(share.stats.shotsOnTarget), xg: pair(share.stats.xg),
  }
  if (share.kind === 'tactics') {
    const formation = Object.hasOwn(FORMATIONS, share.formationId) ? FORMATIONS[share.formationId] : undefined
    if (!formation) return undefined
    const instructions = tryValidateInstructions(share.instructions)
    return {
      kind: 'tactics', formationId: formation.id,
      ...(isStyleId(share.styleId) ? { styleId: share.styleId } : {}),
      ...(instructions.ok ? { instructions: instructions.value } : {}),
      ...(isMatchPlanId(share.matchPlanId) ? { matchPlanId: share.matchPlanId } : {}),
      familiarityPct: finite(share.familiarityPct),
      slots: share.slots.flatMap(item => {
        const slot = formation.slots.find(candidate => candidate.id === item.slotId)
        if (!slot || !Object.hasOwn(ROLES, item.roleId)) return []
        return [{ slotId: slot.id, position: slot.position, roleId: item.roleId, x: finite(item.x), y: finite(item.y) }]
      }),
    }
  }
  if (share.kind === 'lineup') {
    const formation = Object.hasOwn(FORMATIONS, share.formationId) ? FORMATIONS[share.formationId] : undefined
    if (!formation) return undefined
    return {
      kind: 'lineup', formationId: formation.id, avgCa: finite(share.avgCa), familiarityPct: finite(share.familiarityPct),
      starters: share.starters.flatMap(item => {
        const slot = formation.slots.find(candidate => candidate.id === item.slotId)
        if (!slot) return []
        // 标签和昵称属于不可信的自由文本；只用服务端已知的角色枚举。
        const role = Object.values(ROLES).find(candidate => candidate.label === item.roleLabel && candidate.position === slot.position)
        return [{ slotId: slot.id, position: slot.position, ...(role ? { roleId: role.id } : {}), ca: finite(item.ca), proficiency: finite(item.proficiency) }]
      }),
    }
  }
  return undefined
}
