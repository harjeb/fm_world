import type { AttrKey, PitchPosition, Position, RoleId } from '../types.ts'
import { attrRating } from '../scale.ts'

export type RoleDef = {
  id: RoleId
  position: Position
  label: string
  desc: string
  weights: Partial<Record<AttrKey, number>>
  holdBack: boolean
  forwardRun: number
  pressBias: number
  supportBias: number
  widthBias: number
}

export const ROLES: Record<RoleId, RoleDef> = {
  gk_line: {
    id: 'gk_line',
    position: 'GK',
    label: '门线门将',
    desc: '更重扑救与手控，优先守住球门',
    weights: { reflexes: 0.4, handling: 0.3, oneOnOne: 0.2, composure: 0.1 },
    holdBack: true,
    forwardRun: 0,
    pressBias: 0,
    supportBias: 0,
    widthBias: 0,
  },
  gk_sweeper: {
    id: 'gk_sweeper',
    position: 'GK',
    label: '清道夫门将',
    desc: '更积极出击处理身后球，并参与出球',
    weights: { rushing: 0.35, reflexes: 0.25, passing: 0.2, anticipation: 0.1, oneOnOne: 0.1 },
    holdBack: true,
    forwardRun: 0,
    pressBias: 0,
    supportBias: 0.2,
    widthBias: 0,
  },
  cb_stopper: {
    id: 'cb_stopper',
    position: 'CB',
    label: '上抢中卫',
    desc: '主动压迫与对抗，离开位置后需要队友补位',
    weights: { tackling: 0.3, strength: 0.25, defPos: 0.2, heading: 0.15, composure: 0.1 },
    holdBack: false,
    forwardRun: 0.05,
    pressBias: 0.8,
    supportBias: 0.1,
    widthBias: 0.1,
  },
  cb_cover: {
    id: 'cb_cover',
    position: 'CB',
    label: '拖后中卫',
    desc: '守身后与补位；进攻时明确留后',
    weights: { defPos: 0.3, anticipation: 0.25, tackling: 0.2, speed: 0.15, teamwork: 0.1 },
    holdBack: true,
    forwardRun: 0,
    pressBias: 0.3,
    supportBias: 0.2,
    widthBias: 0.1,
  },
  cb_ball: {
    id: 'cb_ball',
    position: 'CB',
    label: '出球中卫',
    desc: '参与后场组织，但回追与保护仍优先',
    weights: { passing: 0.25, composure: 0.2, defPos: 0.2, anticipation: 0.15, vision: 0.1, tackling: 0.1 },
    holdBack: false,
    forwardRun: 0.15,
    pressBias: 0.3,
    supportBias: 0.6,
    widthBias: 0.2,
  },
  w_winger: {
    id: 'w_winger',
    position: 'W',
    label: '突击边路',
    desc: '拉开宽度、持球突破、下底',
    weights: { dribbling: 0.3, acceleration: 0.2, speed: 0.15, offBall: 0.15, agility: 0.1, passing: 0.1 },
    holdBack: false,
    forwardRun: 0.85,
    pressBias: 0.4,
    supportBias: 0.3,
    widthBias: 1,
  },
  w_support: {
    id: 'w_support',
    position: 'W',
    label: '边路接应',
    desc: '少冒险突破，多接应与回防',
    weights: { teamwork: 0.2, passing: 0.2, offBall: 0.2, defPos: 0.15, acceleration: 0.15, firstTouch: 0.1 },
    holdBack: false,
    forwardRun: 0.4,
    pressBias: 0.6,
    supportBias: 0.8,
    widthBias: 0.9,
  },
  w_inside: {
    id: 'w_inside',
    position: 'W',
    label: '内切边锋',
    desc: '从边路向禁区肋部切入，增加终结',
    weights: { dribbling: 0.25, shooting: 0.2, offBall: 0.2, acceleration: 0.15, composure: 0.1, passing: 0.1 },
    holdBack: false,
    forwardRun: 0.8,
    pressBias: 0.4,
    supportBias: 0.4,
    widthBias: 0.5,
  },
  w_back: {
    id: 'w_back',
    position: 'W',
    label: '边后卫',
    desc: '守住边路、回追身后，有机会再插上传中',
    weights: { tackling: 0.25, defPos: 0.2, speed: 0.2, passing: 0.15, endurance: 0.1, teamwork: 0.1 },
    holdBack: false,
    forwardRun: 0.35,
    pressBias: 0.5,
    supportBias: 0.6,
    widthBias: 1,
  },
  w_cover_back: {
    id: 'w_cover_back',
    position: 'W',
    label: '内收边卫',
    desc: '进攻留后稳守防线，中卫上抢时主动内收拖后补防中路空当',
    weights: { defPos: 0.25, tackling: 0.25, anticipation: 0.15, teamwork: 0.15, speed: 0.1, strength: 0.1 },
    holdBack: true,
    forwardRun: 0.1,
    pressBias: 0.35,
    supportBias: 0.35,
    widthBias: 0.4,
  },
  w_wingback: {
    id: 'w_wingback',
    position: 'W',
    label: '进攻翼卫',
    desc: '大幅压上套边拉满宽度，高频下底传中，需要队友留后保护',
    weights: { speed: 0.2, acceleration: 0.15, endurance: 0.2, passing: 0.15, dribbling: 0.15, tackling: 0.15 },
    holdBack: false,
    forwardRun: 0.78,
    pressBias: 0.55,
    supportBias: 0.75,
    widthBias: 1,
  },
  cm_organizer: {
    id: 'cm_organizer',
    position: 'CM',
    label: '组织中场',
    desc: '接应、转换方向、创造线路',
    weights: { passing: 0.3, vision: 0.25, decisions: 0.15, firstTouch: 0.15, composure: 0.1, teamwork: 0.05 },
    holdBack: false,
    forwardRun: 0.25,
    pressBias: 0.4,
    supportBias: 1,
    widthBias: 0.3,
  },
  cm_destroyer: {
    id: 'cm_destroyer',
    position: 'CM',
    label: '防守中场',
    desc: '保护后场、截断反击，不必追求最高传球',
    weights: { defPos: 0.25, tackling: 0.25, anticipation: 0.2, teamwork: 0.15, endurance: 0.1, strength: 0.05 },
    holdBack: true,
    forwardRun: 0.05,
    pressBias: 0.9,
    supportBias: 0.4,
    widthBias: 0.3,
  },
  cm_box2box: {
    id: 'cm_box2box',
    position: 'CM',
    label: '前插中场',
    desc: '在两个禁区之间往返，后上进入禁区',
    weights: { endurance: 0.2, offBall: 0.15, tackling: 0.15, passing: 0.15, teamwork: 0.15, acceleration: 0.1, decisions: 0.1 },
    holdBack: false,
    forwardRun: 0.7,
    pressBias: 0.7,
    supportBias: 0.7,
    widthBias: 0.4,
  },
  cm_regista: {
    id: 'cm_regista',
    position: 'CM',
    label: '节拍器',
    desc: '拖后坐镇防线身前梳理球权，擅长大范围转移调度节奏',
    weights: { passing: 0.3, vision: 0.25, composure: 0.15, decisions: 0.15, firstTouch: 0.1, defPos: 0.05 },
    holdBack: true,
    forwardRun: 0.1,
    pressBias: 0.35,
    supportBias: 0.9,
    widthBias: 0.25,
  },
  cm_mezzala: {
    id: 'cm_mezzala',
    position: 'CM',
    label: '肋部前腰',
    desc: '拉向肋部半空间接应与穿插，串联边中并斜插禁区威胁球门',
    weights: { dribbling: 0.22, passing: 0.22, offBall: 0.18, vision: 0.16, acceleration: 0.12, shooting: 0.1 },
    holdBack: false,
    forwardRun: 0.75,
    pressBias: 0.55,
    supportBias: 0.8,
    widthBias: 0.65,
  },
  ss_shadow: {
    id: 'ss_shadow',
    position: 'ST',
    label: '游弋影锋',
    desc: '游弋在防线与中场之间的空当，回撤串联、二点前插并完成终结',
    weights: { offBall: 0.22, dribbling: 0.18, passing: 0.18, shooting: 0.18, vision: 0.14, firstTouch: 0.1 },
    holdBack: false,
    forwardRun: 0.78,
    pressBias: 0.55,
    supportBias: 0.85,
    widthBias: 0.45,
  },
  st_finisher: {
    id: 'st_finisher',
    position: 'ST',
    label: '终结前锋',
    desc: '抢点、制造单刀、完成终结',
    weights: { shooting: 0.35, offBall: 0.2, composure: 0.2, firstTouch: 0.1, acceleration: 0.1, heading: 0.05 },
    holdBack: false,
    forwardRun: 1,
    pressBias: 0.3,
    supportBias: 0.3,
    widthBias: 0.3,
  },
  st_target: {
    id: 'st_target',
    position: 'ST',
    label: '支点前锋',
    desc: '背身护球、争顶、为队友做球',
    weights: { strength: 0.25, heading: 0.2, shooting: 0.2, firstTouch: 0.15, teamwork: 0.1, passing: 0.1 },
    holdBack: false,
    forwardRun: 0.45,
    pressBias: 0.5,
    supportBias: 0.8,
    widthBias: 0.4,
  },
  st_runner: {
    id: 'st_runner',
    position: 'ST',
    label: '跑位前锋',
    desc: '冲击身后、拉开防线、接直塞',
    weights: { acceleration: 0.25, speed: 0.2, offBall: 0.25, shooting: 0.2, composure: 0.05, dribbling: 0.05 },
    holdBack: false,
    forwardRun: 1,
    pressBias: 0.45,
    supportBias: 0.4,
    widthBias: 0.5,
  },
  st_pressing: {
    id: 'st_pressing',
    position: 'ST',
    label: '逼抢前锋',
    desc: '丢球即反抢压迫对方中卫与出球点，积极回撤协防',
    weights: { endurance: 0.2, acceleration: 0.2, teamwork: 0.15, shooting: 0.2, tackling: 0.1, offBall: 0.15 },
    holdBack: false,
    forwardRun: 0.85,
    pressBias: 0.95,
    supportBias: 0.65,
    widthBias: 0.45,
  },
}

export const ROLES_BY_POSITION: Record<Position, RoleId[]> = {
  GK: ['gk_line', 'gk_sweeper'],
  CB: ['cb_stopper', 'cb_cover', 'cb_ball'],
  W: ['w_winger', 'w_support', 'w_inside', 'w_back', 'w_cover_back', 'w_wingback'],
  CM: ['cm_organizer', 'cm_destroyer', 'cm_box2box', 'cm_regista', 'cm_mezzala'],
  ST: ['st_finisher', 'st_target', 'st_runner', 'ss_shadow', 'st_pressing'],
}

/** 实况 13 个球场位置各自对应的合法职责列表（第一项为该位置默认推荐职责）。 */
export const ROLES_BY_PITCH_POSITION: Record<PitchPosition, RoleId[]> = {
  GK: ['gk_line', 'gk_sweeper'],
  CB: ['cb_stopper', 'cb_cover', 'cb_ball'],
  LB: ['w_back', 'w_cover_back', 'w_wingback', 'w_support'],
  RB: ['w_back', 'w_cover_back', 'w_wingback', 'w_support'],
  DMF: ['cm_destroyer', 'cm_regista', 'cm_organizer', 'cm_box2box'],
  CMF: ['cm_organizer', 'cm_box2box', 'cm_mezzala', 'cm_regista', 'cm_destroyer'],
  AMF: ['cm_organizer', 'cm_mezzala', 'cm_box2box', 'ss_shadow'],
  LMF: ['w_support', 'w_winger', 'w_inside', 'w_wingback', 'w_back'],
  RMF: ['w_support', 'w_winger', 'w_inside', 'w_wingback', 'w_back'],
  LWF: ['w_winger', 'w_inside', 'w_support'],
  RWF: ['w_winger', 'w_inside', 'w_support'],
  SS: ['ss_shadow', 'st_runner', 'st_finisher', 'st_pressing', 'cm_organizer'],
  CF: ['st_finisher', 'st_target', 'st_runner', 'st_pressing', 'ss_shadow'],
}

export function rolesForPitchPosition(position: PitchPosition): RoleId[] {
  return ROLES_BY_PITCH_POSITION[position]
}

export function defaultRoleForPitchPosition(position: PitchPosition): RoleId {
  return ROLES_BY_PITCH_POSITION[position][0]
}

export function isRoleValidForPitchPosition(roleId: RoleId, pitchPosition: PitchPosition, slotCoarse?: Position): boolean {
  const role = ROLES[roleId]
  if (!role) return false
  if (pitchPosition === 'GK' || slotCoarse === 'GK') return role.position === 'GK'
  if (role.position === 'GK') return false
  if (ROLES_BY_PITCH_POSITION[pitchPosition].includes(roleId)) return true
  return slotCoarse !== undefined && role.position === slotCoarse
}

/** 边路站得比这个深度（0 = 本方球门线）还靠后，就是边后卫：引擎按后卫线位跑，自动排阵只给防守型职责。 */
export const FULL_BACK_DEPTH = 0.35
/** 比边后卫靠前、但还在中场线后面的边路是翼卫。 */
export const WING_BACK_DEPTH = 0.45

/**
 * 某个阵型槽位上自动排阵可以挑的职责。
 * 传入实况生效位置时直接按 `ROLES_BY_PITCH_POSITION` 返回；否则兼容按坐标深度分流。
 */
export function rolesForSlot(slot: { position: Position; x: number }, pitchPosition?: PitchPosition): RoleId[] {
  if (pitchPosition) return ROLES_BY_PITCH_POSITION[pitchPosition]
  if (slot.position !== 'W') return ROLES_BY_POSITION[slot.position]
  if (slot.x < FULL_BACK_DEPTH) return ['w_back', 'w_cover_back', 'w_wingback', 'w_support']
  if (slot.x < WING_BACK_DEPTH) return ['w_support', 'w_wingback', 'w_back', 'w_winger']
  return ['w_winger', 'w_support', 'w_inside']
}

/** playerIsGk 决定属性按哪种尺度换算；门将和外场互相客串时不能用职责的位置来判断。 */
export function roleFit(playerAttrs: Record<string, number>, roleId: RoleId, playerIsGk = ROLES[roleId].position === 'GK'): number {
  const role = ROLES[roleId]
  let sum = 0
  let total = 0
  for (const [key, weight] of Object.entries(role.weights) as [AttrKey, number][]) {
    sum += attrRating(key, playerAttrs[key] ?? 0, playerIsGk) * weight
    total += weight
  }
  return total > 0 ? sum / total : 0
}
