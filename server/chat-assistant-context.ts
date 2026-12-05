import type { ChatAttachment, ChatSharedCard } from '../src/game/chat.ts'
import { ROUTE_EFFECT_DESC, ROUTE_LABELS } from '../src/game/data/events.ts'
import { FORMATIONS } from '../src/game/data/formations.ts'
import { ROLES } from '../src/game/data/roles.ts'
import { skillEffectText } from '../src/game/data/skill-effects.ts'
import { SKILLS, skillCategory } from '../src/game/data/skills.ts'
import { isMatchPlanId, MATCH_PLANS } from '../src/game/pes/match-plan.ts'
import { INSTRUCTION_GROUPS, isStyleId, STYLES_REV3, tryValidateInstructions } from '../src/game/pes/tactics.ts'
import { mainAttrsFor } from '../src/game/scale.ts'
import { POSITIONS, type SkillTier } from '../src/game/types.ts'

const finite = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null
const pair = (value: unknown): (number | null)[] | undefined => Array.isArray(value) && value.length === 2 ? value.map(finite) : undefined

/** 模型使用与战术界面相同的字段名和选项；不把历史快照缺少的高级指令当作观测事实。 */
export function assistantInstructionLabels(instructions: unknown): Record<string, string> | undefined {
  const checked = tryValidateInstructions(instructions)
  if (!checked.ok) return undefined
  return Object.fromEntries(INSTRUCTION_GROUPS.flatMap(group => group.fields.flatMap(field => {
    const value = field.id.split('.').reduce<unknown>((node, key) =>
      node && typeof node === 'object' && Object.hasOwn(node, key) ? (node as Record<string, unknown>)[key] : undefined, checked.value)
    const option = field.options.find(item => item.value === value)
    return option ? [[field.label, option.label]] : []
  })))
}

/** 只取分享弹窗已经展示的数据和说明，不使用卡名、球员名、ID 或其他存档内容。 */
export function assistantCardDetails(card: ChatSharedCard) {
  const isGk = (finite(card.positions.GK) ?? 0) > 0
  const route = card.routeId && Object.hasOwn(ROUTE_LABELS, card.routeId) ? card.routeId : undefined
  return {
    kind: 'card' as const, ca: finite(card.ca),
    positions: POSITIONS.flatMap(position => {
      const proficiency = finite(card.positions[position])
      return proficiency !== null && proficiency > 0 ? [{ position, proficiency }] : []
    }),
    attrs: mainAttrsFor(isGk).flatMap(attr => {
      const value = finite(card.attrs[attr])
      return value !== null ? [{ attr, value }] : []
    }),
    ...(route ? { route: { id: route, name: ROUTE_LABELS[route], effect: ROUTE_EFFECT_DESC[route] } } : {}),
    skills: [...new Set(card.skills)].filter(id => Object.hasOwn(SKILLS, id)).map(id => {
      const raw = card.skillTiers?.[id]
      const tier: SkillTier = raw === 'gold' || raw === 'rainbow' ? raw : 'silver'
      return { id, name: SKILLS[id].name, category: skillCategory(id), tier, effect: skillEffectText(id, tier) }
    }),
  }
}

/** 只取玩家主动分享的已公开数值、受控枚举及公开说明；不传姓名、账号、存档或自定义文字。 */
export function assistantShareDetails(share?: ChatAttachment) {
  if (!share) return undefined
  if (share.kind === 'card') return assistantCardDetails(share)
  if (share.kind === 'performance') return {
    kind: 'performance' as const, period: share.period, competition: share.competition, seasonIndex: finite(share.seasonIndex), isGk: share.isGk,
    totals: Object.fromEntries(['appearances', 'minutes', 'wins', 'resultsKnown', 'goals', 'assists', 'shots', 'shotsOnTarget', 'xg', 'chancesCreated', 'xa', 'passes', 'passesCompleted', 'tackles', 'interceptions', 'saves', 'goalsConceded', 'cleanSheets', 'claims', 'xgConceded', 'rating'].map(key => [key, finite(share.totals[key as keyof typeof share.totals])])),
    coverage: Object.fromEntries(Object.entries(share.totals.coverage).map(([key, value]) => [key, finite(value)])),
  }
  if (share.kind === 'match') return {
    kind: 'match' as const, score: { home: finite(share.score.home), away: finite(share.score.away) },
    ...(share.shootout ? { shootout: { home: finite(share.shootout.home), away: finite(share.shootout.away) } } : {}),
    possession: pair(share.stats.possession), shots: pair(share.stats.shots),
    shotsOnTarget: pair(share.stats.shotsOnTarget), xg: pair(share.stats.xg),
  }
  if (share.kind === 'tactics') {
    const formation = Object.hasOwn(FORMATIONS, share.formationId) ? FORMATIONS[share.formationId] : undefined
    if (!formation) return undefined
    return {
      kind: 'tactics' as const, formationId: formation.id,
      ...(isStyleId(share.styleId) ? { styleName: STYLES_REV3[share.styleId].name } : {}),
      instructions: assistantInstructionLabels(share.instructions),
      ...(isMatchPlanId(share.matchPlanId) ? { matchPlanName: MATCH_PLANS[share.matchPlanId].name } : {}),
      familiarityPct: finite(share.familiarityPct),
      slots: share.slots.flatMap(item => {
        const slot = formation.slots.find(candidate => candidate.id === item.slotId)
        const role = Object.hasOwn(ROLES, item.roleId) ? ROLES[item.roleId] : undefined
        if (!slot || !role || role.position !== slot.position) return []
        return [{ slotId: slot.id, label: slot.label, position: slot.position, roleId: role.id, roleLabel: role.label, x: finite(item.x), y: finite(item.y) }]
      }),
    }
  }
  if (share.kind === 'lineup') {
    const formation = Object.hasOwn(FORMATIONS, share.formationId) ? FORMATIONS[share.formationId] : undefined
    if (!formation) return undefined
    return {
      kind: 'lineup' as const, formationId: formation.id, avgCa: finite(share.avgCa), familiarityPct: finite(share.familiarityPct),
      starters: share.starters.flatMap(item => {
        const slot = formation.slots.find(candidate => candidate.id === item.slotId)
        if (!slot) return []
        // 标签和昵称属于不可信的自由文本；只用服务端已知的角色枚举。
        const role = Object.values(ROLES).find(candidate => candidate.label === item.roleLabel && candidate.position === slot.position)
        return [{ slotId: slot.id, position: slot.position, ...(role ? { roleId: role.id } : {}), ca: finite(item.ca), proficiency: finite(item.proficiency) }]
      }),
    }
  }
  if (share.kind === 'best-xi') {
    const formation = Object.hasOwn(FORMATIONS, share.formationId) ? FORMATIONS[share.formationId] : undefined
    if (!formation) return undefined
    return {
      kind: 'best-xi' as const,
      tier: share.tier,
      tierLabel: share.tierLabel,
      seasonIndex: finite(share.seasonIndex),
      dateLabel: share.dateLabel,
      rounds: share.rounds.map(finite),
      formationId: formation.id,
      avgRating: finite(share.avgRating),
      ownCount: finite(share.ownCount),
      players: share.players.map((p) => ({
        slotLabel: p.slotLabel,
        position: p.position,
        isMvp: p.playerId === share.mvpPlayerId,
        rating: finite(p.rating),
        appearances: finite(p.appearances),
        minutes: finite(p.minutes),
        goals: finite(p.goals),
        assists: finite(p.assists),
        ...(p.saves !== undefined ? { saves: finite(p.saves) } : {}),
        ...(p.goalsConceded !== undefined ? { goalsConceded: finite(p.goalsConceded) } : {}),
        ...(p.cleanSheets !== undefined ? { cleanSheets: finite(p.cleanSheets) } : {}),
      })),
    }
  }
  return undefined
}
