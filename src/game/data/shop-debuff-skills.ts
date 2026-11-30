import type { AttrKey, GameState, ShopDebuffSkillId } from '../types.ts'
import { isMainAttr } from '../scale.ts'
import type { ShopSkillDef, ShopSkillGroup, ShopSkillScope } from './shop-skills.ts'

/** 进入首发抽选池的第一个赛季；此前生成的赛季货架保持不变。 */
export const SHOP_DEBUFF_FIRST_SEASON = 4

export type DebuffChannel = 'passAttack' | 'passDefense' | 'duelAttack' | 'duelDefense' | 'shotAim' | 'shotFinish' | 'keeperSave'
export type DebuffTrigger =
  | 'nearThrough' | 'nearDribble' | 'keeperVsCloseShot' | 'shooterVsKeeper'
  | 'nearShort' | 'nearCross' | 'nearLong' | 'pressKeeper' | 'wideCross'
  | 'centralDribble' | 'wideDribble' | 'boxDribble' | 'tiredTackler' | 'earlyDribble' | 'lateTiredDribble'
  | 'closeLongShot' | 'markedHeader' | 'keeperVsTightAngle' | 'keeperVsLongShot' | 'keeperVsHeader'

type DebuffEffect = { channel: DebuffChannel; trigger: DebuffTrigger; amount: number }
type DebuffBook = ShopSkillDef & DebuffEffect

function book(
  id: ShopDebuffSkillId, name: string, scope: ShopSkillScope, group: ShopSkillGroup, attr: AttrKey,
  condition: string, channel: DebuffChannel, trigger: DebuffTrigger, amount: number,
): DebuffBook {
  const main = isMainAttr(attr, scope === 'gk') && (scope !== 'any' || isMainAttr(attr, true))
  const thresholds = main ? { silver: 600, gold: 750, rainbow: 900 } : { silver: 8, gold: 11, rainbow: 14 }
  return { id, name, scope, group, desc: '满足条件时，压低对手本次动作的有效表现。', condition, category: group === 'auxiliary' ? 'auxiliary' : 'main', cost: '中', requires: [{ attr, ...thresholds }], channel, trigger, amount }
}

export const SHOP_DEBUFF_SKILLS: Record<ShopDebuffSkillId, DebuffBook> = {
  sh_d_break_through: book('sh_d_break_through', '直塞断拍', 'field', 'defense', 'anticipation', '作为距离持球人最近的对手，在 5 米内干扰直塞', 'passAttack', 'nearThrough', 5.5),
  sh_d_read_feint: book('sh_d_read_feint', '贴身拆招', 'field', 'defense', 'defPos', '在 5 米内与持球人进行盘带对抗', 'duelAttack', 'nearDribble', 3.5),
  sh_d_gk_read_finisher: book('sh_d_gk_read_finisher', '门线识招', 'gk', 'gk', 'decisions', '门将在位面对禁区内距球门不超过 12 米的运动战脚射', 'shotFinish', 'keeperVsCloseShot', 5),
  sh_d_disguise_finish: book('sh_d_disguise_finish', '假眼真射', 'field', 'forward', 'composure', '在禁区内距球门不超过 12 米处运动战脚射，且门将在位', 'keeperSave', 'shooterVsKeeper', 4.5),
  sh_d_short_jam: book('sh_d_short_jam', '短传卡拍', 'field', 'midfield', 'tackling', '作为最近对手，在 5 米内干扰短传', 'passAttack', 'nearShort', 4),
  sh_d_cross_jam: book('sh_d_cross_jam', '封脚截弧', 'field', 'wing', 'agility', '作为最近对手，在 5 米内干扰传中', 'passAttack', 'nearCross', 6),
  sh_d_long_jam: book('sh_d_long_jam', '长传乱步', 'field', 'midfield', 'anticipation', '作为最近对手，在 5 米内干扰长传', 'passAttack', 'nearLong', 4.5),
  sh_d_keeper_press: book('sh_d_keeper_press', '逼门将出球', 'field', 'forward', 'offBall', '作为最近对手，在 5 米内逼抢短传或长传出球的门将', 'passAttack', 'pressKeeper', 6),
  sh_d_weak_side_probe: book('sh_d_weak_side_probe', '弱侧诱截', 'field', 'wing', 'vision', '从边路传中时，干扰线路上的主要拦截者', 'passDefense', 'wideCross', 4),
  sh_d_central_channel: book('sh_d_central_channel', '中轴封步', 'field', 'midfield', 'defPos', '在中路距持球人 5 米内进行盘带对抗', 'duelAttack', 'centralDribble', 4),
  sh_d_touchline_lock: book('sh_d_touchline_lock', '贴线锁步', 'field', 'wing', 'speed', '在边路距持球人 5 米内进行盘带对抗', 'duelAttack', 'wideDribble', 5),
  sh_d_box_footwork: book('sh_d_box_footwork', '禁区影步', 'field', 'defense', 'tackling', '在己方禁区内距持球人 5 米内进行盘带对抗', 'duelAttack', 'boxDribble', 5.5),
  sh_aux_d_tired_tackler: book('sh_aux_d_tired_tackler', '磨掉最后一步', 'field', 'auxiliary', 'endurance', '盘带时正面挑战 5 米内、比赛体力低于 55% 的防守者', 'duelDefense', 'tiredTackler', 4),
  sh_aux_d_early_duel: book('sh_aux_d_early_duel', '开局扰拍', 'field', 'auxiliary', 'anticipation', '前 15 分钟，在距持球人 5 米内进行盘带对抗', 'duelAttack', 'earlyDribble', 3),
  sh_aux_d_late_duel: book('sh_aux_d_late_duel', '终场绞索', 'field', 'auxiliary', 'endurance', '第 75 分钟起，在 5 米内面对比赛体力低于 65% 的盘带者', 'duelAttack', 'lateTiredDribble', 5),
  sh_d_close_long_shot: book('sh_d_close_long_shot', '远射扰轴', 'field', 'defense', 'composure', '作为最近的外场防守者，在 5 米内干扰禁区外运动战脚射', 'shotAim', 'closeLongShot', 3.5),
  sh_d_header_contact: book('sh_d_header_contact', '起跳扰位', 'field', 'defense', 'heading', '作为最近的外场防守者，在 3.5 米内干扰运动战头球攻门', 'shotAim', 'markedHeader', 4),
  sh_d_gk_near_post_bait: book('sh_d_gk_near_post_bait', '近柱迷阵', 'gk', 'gk', 'oneOnOne', '门将在位面对 12 米内、射门角度小于 36° 的运动战脚射', 'shotAim', 'keeperVsTightAngle', 4),
  sh_d_gk_long_shot_show: book('sh_d_gk_long_shot_show', '远射假门线', 'gk', 'gk', 'defPos', '门将在位面对 23 米外禁区外的运动战脚射', 'shotAim', 'keeperVsLongShot', 3),
  sh_d_gk_header_call: book('sh_d_gk_header_call', '高球声势', 'gk', 'gk', 'rushing', '门将在位面对运动战头球攻门', 'shotAim', 'keeperVsHeader', 3),
}

export const SHOP_DEBUFF_SKILL_IDS = Object.keys(SHOP_DEBUFF_SKILLS) as ShopDebuffSkillId[]
export const SHOP_DEBUFF_OUTFIELD_IDS = SHOP_DEBUFF_SKILL_IDS.filter(id => SHOP_DEBUFF_SKILLS[id].category === 'main' && SHOP_DEBUFF_SKILLS[id].scope === 'field')
export const SHOP_DEBUFF_GK_IDS = SHOP_DEBUFF_SKILL_IDS.filter(id => SHOP_DEBUFF_SKILLS[id].scope === 'gk')
export const SHOP_DEBUFF_AUX_IDS = SHOP_DEBUFF_SKILL_IDS.filter(id => SHOP_DEBUFF_SKILLS[id].category === 'auxiliary')

export function isShopDebuffSkill(id: string): id is ShopDebuffSkillId {
  return Object.hasOwn(SHOP_DEBUFF_SKILLS, id)
}

export function isUnreleasedShopDebuff(game: Pick<GameState, 'season' | 'world'>, id: string): boolean {
  return isShopDebuffSkill(id) && (game.world?.seasonIndex ?? game.season?.index ?? 1) < SHOP_DEBUFF_FIRST_SEASON
}

const EFFECT_LABEL = { passAttack: '传球评分', passDefense: '拦截评分', duelAttack: '盘带评分', duelDefense: '防守评分', shotAim: '射正率', shotFinish: '终结评分', keeperSave: '扑救评分' } satisfies Record<DebuffChannel, string>

export function shopDebuffEffectText(id: ShopDebuffSkillId, multiplier: number): string {
  const effect = SHOP_DEBUFF_SKILLS[id]
  const amount = Math.round(effect.amount * multiplier * 10) / 10
  return `${effect.condition}：对手本次${EFFECT_LABEL[effect.channel]} −${amount}${effect.channel === 'shotAim' ? ' 个百分点' : ''}。同类减益只取最强，不叠加。`
}
