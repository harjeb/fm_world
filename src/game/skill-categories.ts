import type { SkillId } from './types.ts'

export type SkillCategory = 'main' | 'auxiliary'
export const MAIN_SKILL_CAPACITY = 4
export const AUXILIARY_SKILL_CAPACITY = 2

/** 传奇挑战中以恢复训练体力、比赛体力或减少体力消耗为主的技能。
 * 保持 ID 与存档不变：已有球员、已装备及未装备卡和技能书均按当前类别即时显示。
 * 压迫机器同时改变压迫倾向，仍作为主技能。 */
export const RECOVERY_AUXILIARY_SKILLS: readonly SkillId[] = [
  'lg_iron_constitution', 'lg_recovery_pro',
  'lg_goal_second_wind', 'lg_assist_second_wind', 'lg_tackle_second_wind', 'lg_save_second_wind', 'lg_second_win', 'lg_halftime_recovery',
  'lg_marathon', 'lg_second_half_legs', 'lg_defensive_economy', 'lg_off_ball_economy', 'lg_wing_engine', 'lg_gk_economy', 'lg_stamina_regen',
]
const RECOVERY_AUXILIARY_SET: ReadonlySet<SkillId> = new Set(RECOVERY_AUXILIARY_SKILLS)

export function skillCategory(id: SkillId): SkillCategory {
  return id === 'injury_prevention' || id === 'injury_resilience' || id.startsWith('sh_aux_') || RECOVERY_AUXILIARY_SET.has(id) ? 'auxiliary' : 'main'
}

export function skillCapacity(category: SkillCategory): number {
  return category === 'main' ? MAIN_SKILL_CAPACITY : AUXILIARY_SKILL_CAPACITY
}
