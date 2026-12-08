import type { AttrKey, GameState, ShopInjuryAuxSkillId } from '../types.ts'
import type { ShopSkillDef } from './shop-skills.ts'

/** 进入商店辅助书首发抽选池的第一个赛季；此前生成的赛季货架与库存均保持不变。 */
export const SHOP_INJURY_FIRST_SEASON = 5

const HIDDEN_THRESHOLDS = { silver: 8, gold: 11, rainbow: 14 } as const

function injuryAuxSkill(
  id: ShopInjuryAuxSkillId,
  name: string,
  attr: AttrKey,
  cost: '低' | '中' | '高',
  desc: string,
  condition: string,
): ShopSkillDef {
  return {
    id,
    name,
    desc,
    condition,
    cost,
    scope: 'any',
    group: 'auxiliary',
    category: 'auxiliary',
    requires: [{ attr, ...HIDDEN_THRESHOLDS }],
  }
}

export const SHOP_INJURY_AUX_SKILLS: Record<ShopInjuryAuxSkillId, ShopSkillDef> = {
  sh_aux_fatigue_shield: injuryAuxSkill(
    'sh_aux_fatigue_shield',
    '疲态防伤',
    'endurance',
    '中',
    '体力下降后及时收步护体，减轻疲态身体接触带来的受伤风险。',
    '比赛体力低于 70% 时',
  ),
  sh_aux_foul_shield: injuryAuxSkill(
    'sh_aux_foul_shield',
    '犯规护盾',
    'decisions',
    '中',
    '遭对手犯规侵犯时提前卸力收腿，大幅降低犯规致伤概率与伤停幅度。',
    '被犯规引发身体接触时',
  ),
  sh_aux_tackle_cushion: injuryAuxSkill(
    'sh_aux_tackle_cushion',
    '顺势卸力',
    'agility',
    '低',
    '在一对一正面拼抢倒地瞬间顺势卸力，降低常规抢断身体接触的受伤风险。',
    '遭遇常规抢断对抗时',
  ),
  sh_aux_severity_cap: injuryAuxSkill(
    'sh_aux_severity_cap',
    '重伤化轻',
    'endurance',
    '中',
    '具备良好的伤病保护与缓冲能力，显著压低中重度伤停天数并限制单次伤停上限。',
    '受伤天数结算时（初始 ≥ 6 游戏日）',
  ),
  sh_aux_team_med_aura: injuryAuxSkill(
    'sh_aux_team_med_aura',
    '随队护航',
    'teamwork',
    '中',
    '在场时提醒队友避险与合理卡位，降低全队场上球员的身体接触受伤风险（同队不叠加）。',
    '在场时全队生效（不叠加取最高档）',
  ),
}

export const SHOP_INJURY_AUX_IDS = Object.keys(SHOP_INJURY_AUX_SKILLS) as ShopInjuryAuxSkillId[]

export function isShopInjuryAuxSkill(id: string): id is ShopInjuryAuxSkillId {
  return Object.hasOwn(SHOP_INJURY_AUX_SKILLS, id)
}

export function isUnreleasedShopInjuryAux(game: Pick<GameState, 'season' | 'world'>, id: string): boolean {
  return isShopInjuryAuxSkill(id) && (game.world?.seasonIndex ?? game.season?.index ?? 1) < SHOP_INJURY_FIRST_SEASON
}

const num = (value: number) => String(Math.round(value * 10) / 10)

export function shopInjuryAuxEffectText(id: ShopInjuryAuxSkillId, m: number): string {
  const cap = Math.max(10, Math.round(18 - (m - 1) * 15))
  switch (id) {
    case 'sh_aux_fatigue_shield':
      return `比赛体力低于 70% 时：身体接触受伤概率 -${num(35 * m)}%。`
    case 'sh_aux_foul_shield':
      return `被犯规引发身体接触时：受伤概率 -${num(45 * m)}%；若仍致伤，初始伤停天数额外 -${num(20 * m)}%。`
    case 'sh_aux_tackle_cushion':
      return `常规抢断身体对抗时：受伤概率 -${num(35 * m)}%。`
    case 'sh_aux_severity_cap':
      return `受伤天数结算（初始 ≥ 6 游戏日）时：超出 5 天部分削减 ${num(50 * m)}%，且初始伤停上限封顶 ${cap} 游戏日。`
    case 'sh_aux_team_med_aura':
      return `在场时全队生效（同队不叠加，取最高档）：全队场上球员身体接触受伤概率 -${num(15 * m)}%。`
  }
}
