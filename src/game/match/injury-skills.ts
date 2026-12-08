import type { SkillId } from '../types.ts'
import { clamp } from './pitch.ts'
import { skillTierMultiplier } from './team.ts'
import type { MatchPlayerState, MatchTeamState } from './types.ts'

export type InjuryContactKind = 'tackle' | 'foul'
export type InjuryMarkSkill = (player: MatchPlayerState, skillId: SkillId, condition: boolean, applied: boolean) => void

/** 受伤概率的 S5+ 辅助技能乘区：与伤病预防、球星特性乘法叠加，兼容旧规则开关。 */
export function injuryRiskScale(
  player: MatchPlayerState,
  team: MatchTeamState | undefined,
  contact: InjuryContactKind | undefined,
  legacyRules: boolean,
  markSkill: InjuryMarkSkill,
): number {
  if (legacyRules) return 1
  let scale = 1

  if (player.skills.includes('sh_aux_fatigue_shield')) {
    const tired = player.stamina / Math.max(1, player.maxStamina) < 0.7
    markSkill(player, 'sh_aux_fatigue_shield', tired, tired)
    if (tired) scale *= clamp(1 - 0.35 * skillTierMultiplier(player, 'sh_aux_fatigue_shield'), 0.2, 1)
  }

  if (player.skills.includes('sh_aux_foul_shield') && contact) {
    const isFoul = contact === 'foul'
    markSkill(player, 'sh_aux_foul_shield', isFoul, isFoul)
    if (isFoul) scale *= clamp(1 - 0.45 * skillTierMultiplier(player, 'sh_aux_foul_shield'), 0.2, 1)
  }

  if (player.skills.includes('sh_aux_tackle_cushion') && contact) {
    const isTackle = contact === 'tackle'
    markSkill(player, 'sh_aux_tackle_cushion', isTackle, isTackle)
    if (isTackle) scale *= clamp(1 - 0.35 * skillTierMultiplier(player, 'sh_aux_tackle_cushion'), 0.2, 1)
  }

  let bestAuraCarrier: MatchPlayerState | null = null
  let bestAuraMultiplier = 0
  for (const mate of team?.players ?? []) {
    if (!mate.onPitch || mate.sentOff || !mate.skills.includes('sh_aux_team_med_aura')) continue
    const mul = skillTierMultiplier(mate, 'sh_aux_team_med_aura')
    if (mul > bestAuraMultiplier) {
      bestAuraMultiplier = mul
      bestAuraCarrier = mate
    }
  }
  if (bestAuraCarrier) {
    markSkill(bestAuraCarrier, 'sh_aux_team_med_aura', true, true)
    scale *= clamp(1 - 0.15 * bestAuraMultiplier, 0.2, 1)
  }

  return scale
}

/** 伤停天数结算：先重伤化轻压低与封顶，再依次应用犯规护盾减伤与伤病韧性折扣。 */
export function injuryRecoveryDaysWithSkills(
  baseDays: number,
  player: MatchPlayerState,
  contact: InjuryContactKind | undefined,
  legacyRules: boolean,
  markSkill: InjuryMarkSkill,
): number {
  let days = baseDays

  if (!legacyRules && player.skills.includes('sh_aux_severity_cap')) {
    const heavy = days >= 6
    markSkill(player, 'sh_aux_severity_cap', heavy, heavy)
    if (heavy) {
      const m = skillTierMultiplier(player, 'sh_aux_severity_cap')
      const cut = Math.min(0.85, 0.5 * m)
      const cap = Math.max(10, Math.round(18 - (m - 1) * 15))
      days = Math.min(cap, Math.max(5, Math.floor(5 + (days - 5) * (1 - cut))))
    }
  }

  if (!legacyRules && contact === 'foul' && player.skills.includes('sh_aux_foul_shield')) {
    const mul = clamp(1 - 0.2 * skillTierMultiplier(player, 'sh_aux_foul_shield'), 0.2, 1)
    days = Math.max(1, Math.ceil(days * mul))
  }

  if (!player.skills.includes('injury_resilience')) return days
  const silverDays = Math.max(1, Math.ceil(days * 0.7))
  return Math.max(1, Math.ceil(days - (days - silverDays) * skillTierMultiplier(player, 'injury_resilience')))
}
