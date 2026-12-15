/**
 * 首发槽位个人行动偏好（5 档滑块：-2 / -1 / 0 / +1 / +2）。
 *
 * 设计原则：
 * - 绑定在阵型槽位（Lineup.slotPreferences[slotId]），随战术预设与备选战术槽保存，换人时替补自动继承。
 * - **职责决定默认档位**：每个职责自带一套默认档位（ROLE_PREFERENCE_BASELINE），不碰滑块也有鲜明个性；
 *   槽位里只存「玩家相对职责默认改过的档位」（绝对档位覆盖，缺省 = 跟随职责默认）。
 * - **按职责分组展示**：同组职责共享 5 项通用偏好（门将 2 项），另外每个职责有 1–2 项其他职责没有的专属行动。
 * - **职责硬约束**：明确要求留后的职责不能被个人习惯突破（ROLE_PREFERENCE_LIMITS），引擎与界面都按上限裁剪。
 * - 仅影响引擎决策效用权重与无球站位，不修改射门/传球/过人本身的基础成功率，保持自然取舍与对抗平衡。
 */
import type {
  FormationId,
  GkPreferenceKey,
  OutfieldPreferenceKey,
  PreferenceKey,
  PreferenceLevel,
  RoleId,
  SlotActionPreferences,
} from './types.ts'
import { FORMATIONS } from './data/formations.ts'

export const PREFERENCE_LEVELS: readonly PreferenceLevel[] = [-2, -1, 0, 1, 2]

export const OUTFIELD_PREFERENCE_KEYS: readonly OutfieldPreferenceKey[] = [
  'shoot',
  'dribble',
  'passRisk',
  'cross',
  'forwardRun',
  'press',
  'trackBack',
  'markTight',
  'stepUp',
  'sweepCover',
  'longSwitch',
  'overlap',
  'invert',
  'backlineCover',
  'highOverlap',
  'tuckIn',
  'earlyCross',
  'byline',
  'hugLine',
  'cutInside',
  'curlShot',
  'dropDeep',
  'killerPass',
  'screen',
  'tackleHard',
  'lateRun',
  'longShot',
  'tempoSwitch',
  'halfSpace',
  'poach',
  'firstTime',
  'holdUp',
  'aerialTarget',
  'runBehind',
  'channelRun',
  'pocket',
  'secondBall',
  'pressForward',
]

export const GK_PREFERENCE_KEYS: readonly GkPreferenceKey[] = [
  'gkDistribution',
  'gkRush',
  'gkQuickRelease',
  'gkSweepHigh',
]

export const ALL_PREFERENCE_KEYS: readonly PreferenceKey[] = [
  ...OUTFIELD_PREFERENCE_KEYS,
  ...GK_PREFERENCE_KEYS,
]

export const PREFERENCE_LEVEL_LABELS: Record<PreferenceLevel, string> = {
  [-2]: '极少',
  [-1]: '偏少',
  [0]: '普通',
  [1]: '偏多',
  [2]: '极多',
}

export interface PreferenceMeta {
  key: PreferenceKey
  label: string
  lowLabel: string
  highLabel: string
  desc: string
  gkOnly?: boolean
  levelLabels?: Record<PreferenceLevel, string>
}

export const PREFERENCE_META: Record<PreferenceKey, PreferenceMeta> = {
  shoot: {
    key: 'shoot',
    label: '射门欲望',
    lowLabel: '团队做球',
    highLabel: '见门就射',
    desc: '拉高后面对未出击门将或禁区边缘也更果断起脚、大幅减少门前回传；拉低后更倾向找机会更好的队友。',
  },
  dribble: {
    key: 'dribble',
    label: '盘带突破',
    lowLabel: '快速出球',
    highLabel: '爱带球突',
    desc: '拉高后前方有空当时更愿意自己带球推进突破；拉低后减少粘球，倾向一两脚出球。',
  },
  passRisk: {
    key: 'passRisk',
    label: '传球冒险度',
    lowLabel: '稳健控球',
    highLabel: '向前直塞',
    desc: '拉高后偏爱向前穿透传球与直塞并抑制无压回传；拉低后优先安全短传与控球倒脚。',
  },
  cross: {
    key: 'cross',
    label: '传中倾向',
    lowLabel: '少传中',
    highLabel: '多起球',
    desc: '拉高后在边路更果断起球找禁区队友；拉低后偏向地面配合、内切突破或自己射门。',
  },
  forwardRun: {
    key: 'forwardRun',
    label: '前插进攻',
    lowLabel: '拖后保护',
    highLabel: '积极压上',
    desc: '拉高后无球前插更频繁、进攻站位更靠前；拉低后留守身后防反击，节省体能。',
  },
  press: {
    key: 'press',
    label: '逼抢积极度',
    lowLabel: '守住位置',
    highLabel: '主动上抢',
    desc: '拉高后对方持球时更愿意离开位置上前逼抢；拉低后优先守住自己的区域，把上抢留给队友。',
  },
  trackBack: {
    key: 'trackBack',
    label: '回防意愿',
    lowLabel: '留前场',
    highLabel: '全力回追',
    desc: '拉高后丢球后更快回追、防守站位更深；拉低后留在前面等反击，但身后更空。',
  },
  markTight: {
    key: 'markTight',
    label: '盯人贴身',
    lowLabel: '保持距离',
    highLabel: '贴身紧逼',
    desc: '拉高后盯人贴得更紧、不给对手舒服接球；拉低后保持身位距离，减少被一脚转身打穿。',
  },
  stepUp: {
    key: 'stepUp',
    label: '上抢截击',
    lowLabel: '留在线上',
    highLabel: '提前截击',
    desc: '上抢中卫专属：对手在身前接球时更早离开防线上前截击、卡住对手转身；身后需要队友补位。',
  },
  sweepCover: {
    key: 'sweepCover',
    label: '拖后补位',
    lowLabel: '平行站位',
    highLabel: '深位扫荡',
    desc: '拖后中卫专属：站在防线身后一个身位，专门清理打身后的直塞，较少上前逼抢。',
  },
  longSwitch: {
    key: 'longSwitch',
    label: '长传转移',
    lowLabel: '短传推进',
    highLabel: '大范围转移',
    desc: '出球中卫专属：更常用对角长传把球转移到弱侧边路，绕开对方的压迫区域。',
  },
  overlap: {
    key: 'overlap',
    label: '套边插上',
    lowLabel: '不套边',
    highLabel: '频繁套边',
    desc: '边后卫专属：同侧队友在前方持球时从外侧高速套上，给传中和二过一创造空间。',
  },
  invert: {
    key: 'invert',
    label: '内收组织',
    lowLabel: '留在边路',
    highLabel: '内收中场',
    desc: '边后卫专属：本方控球时内收到中场位置帮助出球、增加中路人数（与套边互相取舍）。',
  },
  tuckIn: {
    key: 'tuckIn',
    label: '收中接应',
    lowLabel: '贴着边线',
    highLabel: '肋部接应',
    desc: '边路接应专属：控球时向肋部内收，靠近持球人提供短传接应点。',
  },
  earlyCross: {
    key: 'earlyCross',
    label: '提前传中',
    lowLabel: '推进再传',
    highLabel: '45° 早传',
    desc: '边路接应专属：不必下底，在 45° 区域就提前起球找禁区抢点。',
  },
  byline: {
    key: 'byline',
    label: '下底传中',
    lowLabel: '提前起球',
    highLabel: '突到底线',
    desc: '突击边路专属：沿边线一路带到底线附近再传中，压低防线后找倒三角。',
  },
  hugLine: {
    key: 'hugLine',
    label: '贴边拉开',
    lowLabel: '靠内站位',
    highLabel: '贴住边线',
    desc: '突击边路专属：控球时贴着边线站位，把对方防线横向拉开。',
  },
  cutInside: {
    key: 'cutInside',
    label: '内切',
    lowLabel: '沿边推进',
    highLabel: '强行内切',
    desc: '内切边锋专属：持球后向禁区肋部内切，寻找射门或直塞。',
  },
  curlShot: {
    key: 'curlShot',
    label: '肋部兜射',
    lowLabel: '少远射',
    highLabel: '找机会兜远角',
    desc: '内切边锋专属：在禁区前沿肋部更愿意直接兜射远角。',
  },
  dropDeep: {
    key: 'dropDeep',
    label: '回撤要球',
    lowLabel: '留在前面',
    highLabel: '深度回撤',
    desc: '组织中场专属：后场出球时回撤到中卫身前甚至身边要球，帮助摆脱压迫。',
  },
  killerPass: {
    key: 'killerPass',
    label: '致命直塞',
    lowLabel: '稳妥分球',
    highLabel: '找身后空当',
    desc: '组织中场专属：更执着于把球塞到防线身后给前插的队友。',
  },
  screen: {
    key: 'screen',
    label: '屏障防线',
    lowLabel: '自由游走',
    highLabel: '钉在防线前',
    desc: '防守中场专属：防守时站在后卫线正前方、守住中路，不轻易被拉到边路。',
  },
  tackleHard: {
    key: 'tackleHard',
    label: '凶狠抢断',
    lowLabel: '谨慎出脚',
    highLabel: '果断下脚',
    desc: '防守中场专属：更早、更频繁地出脚抢断，抢回球权更多，但犯规风险也更高。',
  },
  lateRun: {
    key: 'lateRun',
    label: '后插上',
    lowLabel: '留在弧顶',
    highLabel: '后插禁区',
    desc: '前插中场专属：球到前场时从第二线插进禁区，打防守球员的盯人空档。',
  },
  longShot: {
    key: 'longShot',
    label: '远射',
    lowLabel: '不远射',
    highLabel: '禁区外开火',
    desc: '前插中场专属：禁区外有射门角度时更愿意直接起脚。',
  },
  poach: {
    key: 'poach',
    label: '抢点包抄',
    lowLabel: '回撤接应',
    highLabel: '盯住门前',
    desc: '终结前锋专属：球在边路时提前插到门前抢点，传中优先找他。',
  },
  firstTime: {
    key: 'firstTime',
    label: '一脚终结',
    lowLabel: '调整再射',
    highLabel: '停球就射',
    desc: '终结前锋专属：禁区内接球后不做多余调整，抓住小角度和紧逼下的出脚机会。',
  },
  holdUp: {
    key: 'holdUp',
    label: '背身做球',
    lowLabel: '转身突破',
    highLabel: '护球回做',
    desc: '支点前锋专属：背身护住球、扛住对抗，把球回做给插上的队友。',
  },
  aerialTarget: {
    key: 'aerialTarget',
    label: '争顶支点',
    lowLabel: '少找头球',
    highLabel: '长传找他',
    desc: '支点前锋专属：队友长传和传中更多以他为目标，利用身体和头球。',
  },
  runBehind: {
    key: 'runBehind',
    label: '冲击身后',
    lowLabel: '回撤接球',
    highLabel: '反复冲刺',
    desc: '跑位前锋专属：贴着最后一名后卫反复启动冲身后，队友直塞更愿意找他。',
  },
  channelRun: {
    key: 'channelRun',
    label: '斜插肋部',
    lowLabel: '走中路',
    highLabel: '拉向肋部',
    desc: '跑位前锋专属：冲刺路线斜向中卫与边后卫之间的肋部空档。',
  },
  pocket: {
    key: 'pocket',
    label: '游弋线间',
    lowLabel: '顶在前面',
    highLabel: '藏在线间',
    desc: '游弋影锋专属：控球时站在对方中场与后卫线之间的空当接球。',
  },
  secondBall: {
    key: 'secondBall',
    label: '二点前插',
    lowLabel: '不跟进',
    highLabel: '弧顶补射',
    desc: '游弋影锋专属：队友在禁区附近持球或传中时，跟到弧顶等待二点球。',
  },
  backlineCover: {
    key: 'backlineCover',
    label: '内收补中',
    lowLabel: '守住边线',
    highLabel: '强力补中',
    desc: '内收边卫专属：无球防守时收窄肋部；中卫前顶上抢时主动内收拖后补防中路空当，控球时也稳守三中卫防线。',
  },
  highOverlap: {
    key: 'highOverlap',
    label: '高频套边',
    lowLabel: '适度套边',
    highLabel: '全线压上',
    desc: '进攻翼卫专属：控球时大幅压上贴边拉满宽度，高频套边下底传中。',
  },
  tempoSwitch: {
    key: 'tempoSwitch',
    label: '大范围调度',
    lowLabel: '稳健短传',
    highLabel: '频繁转移',
    desc: '节拍器专属：坐镇防线身前接应，优先用长传转移拉扯对手防线并掌控节奏。',
  },
  halfSpace: {
    key: 'halfSpace',
    label: '肋部穿插',
    lowLabel: '留在中路',
    highLabel: '深插肋部',
    desc: '肋部前腰专属：控球时主动拉向边中结合的肋部半空间接球并斜插禁区。',
  },
  pressForward: {
    key: 'pressForward',
    label: '前场缠抢',
    lowLabel: '保留体力',
    highLabel: '疯狂反抢',
    desc: '逼抢前锋专属：无球时第一时间压迫对方中卫与出球点，积极回撤协防。',
  },
  gkDistribution: {
    key: 'gkDistribution',
    label: '出球倾向',
    lowLabel: '短传组织',
    highLabel: '大脚反击',
    desc: '拉低后优先短传找后卫与后腰从后场组织；拉高后更倾向长传大脚直接找前场攻击手。',
    gkOnly: true,
    levelLabels: {
      [-2]: '极短传',
      [-1]: '偏短传',
      [0]: '普通',
      [1]: '偏长传',
      [2]: '大脚反击',
    },
  },
  gkRush: {
    key: 'gkRush',
    label: '出击积极度',
    lowLabel: '稳守门线',
    highLabel: '积极出击',
    desc: '拉高后更积极冲出禁区封堵单刀与高球（清道夫型）；拉低后稳守门线，减少出击被吊射风险。',
    gkOnly: true,
    levelLabels: {
      [-2]: '稳守门线',
      [-1]: '偏保守',
      [0]: '普通',
      [1]: '偏积极',
      [2]: '清道夫出击',
    },
  },
  gkQuickRelease: {
    key: 'gkQuickRelease',
    label: '快速发动',
    lowLabel: '稳住节奏',
    highLabel: '抢断即发',
    desc: '门线门将专属：扑救或摘球后更快手抛 / 开出，优先找已经启动的队友打反击。',
    gkOnly: true,
  },
  gkSweepHigh: {
    key: 'gkSweepHigh',
    label: '高位站位',
    lowLabel: '贴近门线',
    highLabel: '禁区前沿',
    desc: '清道夫门将专属：本方控球或对手远离时站得更靠前，随时清理防线身后的直塞。',
    gkOnly: true,
  },
}

/* ---------------------------- 职责分组与默认档位 ---------------------------- */

export type PreferenceGroup = 'gk' | 'cb' | 'fb' | 'wide' | 'mid' | 'fwd'

export const PREFERENCE_GROUP_LABELS: Record<PreferenceGroup, string> = {
  gk: '门将',
  cb: '中卫',
  fb: '边后卫',
  wide: '边路',
  mid: '中场',
  fwd: '前锋',
}

export const ROLE_PREFERENCE_GROUP: Record<RoleId, PreferenceGroup> = {
  gk_line: 'gk',
  gk_sweeper: 'gk',
  cb_stopper: 'cb',
  cb_cover: 'cb',
  cb_ball: 'cb',
  w_back: 'fb',
  w_cover_back: 'fb',
  w_wingback: 'fb',
  w_support: 'wide',
  w_winger: 'wide',
  w_inside: 'wide',
  cm_organizer: 'mid',
  cm_destroyer: 'mid',
  cm_box2box: 'mid',
  cm_regista: 'mid',
  cm_mezzala: 'mid',
  ss_shadow: 'fwd',
  st_finisher: 'fwd',
  st_target: 'fwd',
  st_runner: 'fwd',
  st_pressing: 'fwd',
}

/** 每组共享的通用偏好（外场 5 项、门将 2 项），按该位置最常调的顺序排列。 */
export const GROUP_PREFERENCE_KEYS: Record<PreferenceGroup, readonly PreferenceKey[]> = {
  gk: ['gkDistribution', 'gkRush'],
  cb: ['passRisk', 'dribble', 'forwardRun', 'press', 'markTight'],
  fb: ['forwardRun', 'cross', 'dribble', 'trackBack', 'markTight'],
  wide: ['cross', 'dribble', 'shoot', 'forwardRun', 'trackBack'],
  mid: ['passRisk', 'forwardRun', 'shoot', 'dribble', 'press'],
  fwd: ['shoot', 'dribble', 'passRisk', 'forwardRun', 'press'],
}

/** 同一项偏好在不同位置组里更贴切的叫法。 */
const GROUP_LABEL_OVERRIDES: Partial<Record<PreferenceGroup, Partial<Record<PreferenceKey, string>>>> = {
  cb: { passRisk: '出球冒险', dribble: '带球推进', forwardRun: '压上参与', press: '上抢积极度' },
  fb: { forwardRun: '插上助攻' },
  fwd: { forwardRun: '前插身后', press: '前场逼抢' },
}

/** 每个职责独有的 1–2 项行动（其他职责没有）。 */
export const ROLE_SIGNATURE_KEYS: Record<RoleId, readonly PreferenceKey[]> = {
  gk_line: ['gkQuickRelease'],
  gk_sweeper: ['gkSweepHigh'],
  cb_stopper: ['stepUp'],
  cb_cover: ['sweepCover'],
  cb_ball: ['longSwitch'],
  w_back: ['overlap', 'invert'],
  w_cover_back: ['backlineCover'],
  w_wingback: ['highOverlap'],
  w_support: ['tuckIn', 'earlyCross'],
  w_winger: ['byline', 'hugLine'],
  w_inside: ['cutInside', 'curlShot'],
  cm_organizer: ['dropDeep', 'killerPass'],
  cm_destroyer: ['screen', 'tackleHard'],
  cm_box2box: ['lateRun', 'longShot'],
  cm_regista: ['tempoSwitch'],
  cm_mezzala: ['halfSpace'],
  ss_shadow: ['pocket', 'secondBall'],
  st_finisher: ['poach', 'firstTime'],
  st_target: ['holdUp', 'aerialTarget'],
  st_runner: ['runBehind', 'channelRun'],
  st_pressing: ['pressForward'],
}

/** 职责默认档位：缺省键 = 0。不碰滑块时引擎就按这里踢，保证同位置不同职责有明显差别。 */
export const ROLE_PREFERENCE_BASELINE: Record<RoleId, SlotActionPreferences> = {
  gk_line: { gkRush: -1 },
  gk_sweeper: { gkRush: 1, gkDistribution: -1, gkSweepHigh: 1 },
  cb_stopper: { press: 1, markTight: 1, stepUp: 1 },
  cb_cover: { forwardRun: -1, press: -1, sweepCover: 1 },
  cb_ball: { passRisk: 1, dribble: 1, longSwitch: 1 },
  w_back: { trackBack: 1, overlap: 1 },
  w_cover_back: { forwardRun: -1, trackBack: 2, backlineCover: 1 },
  w_wingback: { forwardRun: 2, cross: 1, highOverlap: 1 },
  w_support: { dribble: -1, trackBack: 1, tuckIn: 1 },
  w_winger: { dribble: 1, cross: 1, trackBack: -1, byline: 1, hugLine: 1 },
  w_inside: { dribble: 1, cross: -1, cutInside: 1, curlShot: 1 },
  cm_organizer: { passRisk: 1, dribble: -1, dropDeep: 1 },
  cm_destroyer: { forwardRun: -1, press: 1, screen: 1 },
  cm_box2box: { forwardRun: 1, press: 1, lateRun: 1 },
  cm_regista: { forwardRun: -1, dribble: -1, passRisk: 1, tempoSwitch: 1 },
  cm_mezzala: { forwardRun: 1, dribble: 1, halfSpace: 1 },
  ss_shadow: { dribble: 1, pocket: 1 },
  st_finisher: { poach: 1, firstTime: 1 },
  st_target: { dribble: -1, holdUp: 1, aerialTarget: 1 },
  st_runner: { forwardRun: 1, runBehind: 1 },
  st_pressing: { press: 2, pressForward: 1 },
}

/** 职责硬约束：必须留后的职责不能被个人习惯突破（[最小档, 最大档]）。 */
export const ROLE_PREFERENCE_LIMITS: Partial<Record<RoleId, Partial<Record<PreferenceKey, readonly [PreferenceLevel, PreferenceLevel]>>>> = {
  cb_cover: { forwardRun: [-2, -1] },
  cb_stopper: { forwardRun: [-2, 1] },
  cb_ball: { forwardRun: [-2, 1] },
  w_cover_back: { forwardRun: [-2, -1] },
  cm_destroyer: { forwardRun: [-2, 0] },
  cm_regista: { forwardRun: [-2, 0] },
}

export const ROLE_LIMIT_REASONS: Partial<Record<RoleId, string>> = {
  cb_cover: '拖后中卫必须留后保护',
  cb_stopper: '中卫不能完全压上',
  cb_ball: '中卫不能完全压上',
  w_cover_back: '内收边卫必须留后保护中路',
  cm_destroyer: '防守中场必须保护身后',
  cm_regista: '节拍器需留在中后场梳理球权',
}

export function isRoleId(value: unknown): value is RoleId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ROLE_PREFERENCE_GROUP, value)
}

export function preferenceGroupForRole(role: RoleId | string | undefined, isGk = false): PreferenceGroup {
  if (isRoleId(role)) return ROLE_PREFERENCE_GROUP[role]
  return isGk ? 'gk' : 'mid'
}

/** 某职责的通用偏好（5 项 / 门将 2 项）。 */
export function roleCommonPreferenceKeys(role: RoleId | string | undefined, isGk = false): readonly PreferenceKey[] {
  return GROUP_PREFERENCE_KEYS[preferenceGroupForRole(role, isGk)]
}

/** 某职责的专属行动（1–2 项）。 */
export function roleSignaturePreferenceKeys(role: RoleId | string | undefined): readonly PreferenceKey[] {
  return isRoleId(role) ? ROLE_SIGNATURE_KEYS[role] : []
}

/** 某职责在引擎里生效的全部偏好键（通用 + 专属）。 */
export function rolePreferenceKeys(role: RoleId | string | undefined, isGk = false): readonly PreferenceKey[] {
  return [...roleCommonPreferenceKeys(role, isGk), ...roleSignaturePreferenceKeys(role)]
}

export function isSignaturePreference(role: RoleId | string | undefined, key: PreferenceKey): boolean {
  return roleSignaturePreferenceKeys(role).includes(key)
}

export function preferenceLimits(role: RoleId | string | undefined, key: PreferenceKey): { min: PreferenceLevel; max: PreferenceLevel } {
  const lim = isRoleId(role) ? ROLE_PREFERENCE_LIMITS[role]?.[key] : undefined
  return lim ? { min: lim[0], max: lim[1] } : { min: -2, max: 2 }
}

function clampLevel(value: number, min: PreferenceLevel, max: PreferenceLevel): PreferenceLevel {
  return Math.max(min, Math.min(max, Math.round(value))) as PreferenceLevel
}

/** 职责默认档位（已按硬约束裁剪）。 */
export function roleDefaultPreference(role: RoleId | string | undefined, key: PreferenceKey): PreferenceLevel {
  const raw = isRoleId(role) ? ROLE_PREFERENCE_BASELINE[role][key] ?? 0 : 0
  const { min, max } = preferenceLimits(role, key)
  return clampLevel(raw, min, max)
}

/** 某项最终生效档位 = 玩家覆盖（若有）否则职责默认，再按职责硬约束裁剪。 */
export function effectivePreferenceValue(
  role: RoleId | string | undefined,
  overrides: SlotActionPreferences | undefined,
  key: PreferenceKey,
): PreferenceLevel {
  const raw = overrides?.[key]
  const base = isPreferenceLevel(raw) ? raw : roleDefaultPreference(role, key)
  const { min, max } = preferenceLimits(role, key)
  return clampLevel(base, min, max)
}

/**
 * 交给比赛引擎的最终偏好：只包含该职责生效的键、且只保留非 0 档位（引擎缺省即 0）。
 * 未知职责（旧数据）退回原始覆盖值，保持旧行为。
 */
export function effectiveSlotPreferences(
  role: RoleId | string | undefined,
  overrides: SlotActionPreferences | undefined,
  isGk: boolean,
): SlotActionPreferences | undefined {
  if (!isRoleId(role)) {
    const legacy = normalizeSlotPreferences(overrides, isGk)
    if (!legacy) return undefined
    const out: SlotActionPreferences = {}
    for (const [k, v] of Object.entries(legacy)) if (v) out[k as PreferenceKey] = v
    return Object.keys(out).length ? out : undefined
  }
  const out: SlotActionPreferences = {}
  for (const key of rolePreferenceKeys(role, isGk)) {
    const value = effectivePreferenceValue(role, overrides, key)
    if (value !== 0) out[key] = value
  }
  return Object.keys(out).length ? out : undefined
}

/** 去掉与职责默认相同、或不属于该职责的覆盖；返回 undefined 表示完全跟随职责默认。 */
export function compactOverridesForRole(
  role: RoleId | string | undefined,
  overrides: SlotActionPreferences | undefined,
  isGk: boolean,
): SlotActionPreferences | undefined {
  const clean = normalizeSlotPreferences(overrides, isGk)
  if (!clean) return undefined
  if (!isRoleId(role)) return clean
  const keys = new Set(rolePreferenceKeys(role, isGk))
  const out: SlotActionPreferences = {}
  for (const [k, v] of Object.entries(clean)) {
    const key = k as PreferenceKey
    if (!keys.has(key) || v === undefined) continue
    const { min, max } = preferenceLimits(role, key)
    const level = clampLevel(v, min, max)
    if (level !== roleDefaultPreference(role, key)) out[key] = level
  }
  return Object.keys(out).length ? out : undefined
}

export function preferenceLabel(key: PreferenceKey, role?: RoleId | string): string {
  const group = role !== undefined ? preferenceGroupForRole(role, PREFERENCE_META[key].gkOnly) : undefined
  return (group && GROUP_LABEL_OVERRIDES[group]?.[key]) ?? PREFERENCE_META[key].label
}

export interface PreferencePreset {
  id: string
  label: string
  desc: string
  gkOnly?: boolean
  /** 只在这些位置组显示；缺省 = 所有外场组。 */
  groups?: readonly PreferenceGroup[]
  values: SlotActionPreferences
}

export const PREFERENCE_PRESETS: readonly PreferencePreset[] = [
  { id: 'default', label: '职责默认', desc: '清除个人调整，完全按当前职责的默认习惯踢', values: {} },
  {
    id: 'finisher',
    label: '果断终结',
    desc: '见门就射、减少回传、积极前插抢点',
    groups: ['fwd', 'wide', 'mid'],
    values: { shoot: 2, passRisk: 1, forwardRun: 1 },
  },
  {
    id: 'dribbler',
    label: '突破爆点',
    desc: '多盘带推进、少无谓传中、敢于起脚',
    groups: ['wide', 'fwd'],
    values: { dribble: 2, shoot: 1, cross: -1, forwardRun: 1 },
  },
  {
    id: 'playmaker',
    label: '传控组织',
    desc: '少粘球、多送威胁直塞、团队做球',
    groups: ['mid', 'fwd', 'cb'],
    values: { shoot: -1, dribble: -1, passRisk: 1 },
  },
  {
    id: 'crosser',
    label: '边路传中',
    desc: '高频下底/提前起球传中、积极前插套边',
    groups: ['wide', 'fb'],
    values: { cross: 2, forwardRun: 1, shoot: -1 },
  },
  {
    id: 'presser',
    label: '高位逼抢',
    desc: '主动上抢、盯人贴身，丢球后就地反抢',
    groups: ['fwd', 'mid', 'cb'],
    values: { press: 2, markTight: 1, forwardRun: 1 },
  },
  {
    id: 'anchor',
    label: '拖后防守',
    desc: '留守防反击、稳健短传出球、全力回追',
    groups: ['mid', 'cb', 'fb', 'wide'],
    values: { forwardRun: -2, passRisk: -1, dribble: -1, shoot: -1, trackBack: 2 },
  },
  { id: 'gk_default', label: '职责默认', desc: '清除个人调整，按当前门将职责的默认出球与出击习惯', gkOnly: true, values: {} },
  {
    id: 'gk_sweeper',
    label: '清道夫出球',
    desc: '短传后场组织 + 积极出击封堵单刀',
    gkOnly: true,
    values: { gkDistribution: -2, gkRush: 2 },
  },
  {
    id: 'gk_direct',
    label: '守线大脚',
    desc: '稳守门线 + 长传大脚直接找前锋',
    gkOnly: true,
    values: { gkDistribution: 2, gkRush: -1 },
  },
]

/** 允许写入槽位的全部键（存档 / 接口校验用，不区分职责）。 */
export function preferenceKeysFor(isGk: boolean): readonly PreferenceKey[] {
  return isGk ? GK_PREFERENCE_KEYS : OUTFIELD_PREFERENCE_KEYS
}

export function preferencePresetsFor(isGk: boolean, role?: RoleId | string): PreferencePreset[] {
  const group = role !== undefined ? preferenceGroupForRole(role, isGk) : undefined
  return PREFERENCE_PRESETS.filter((preset) => {
    if (Boolean(preset.gkOnly) !== isGk) return false
    if (!preset.groups || !group) return true
    return preset.groups.includes(group)
  })
}

export function isPreferenceLevel(value: unknown): value is PreferenceLevel {
  return typeof value === 'number' && Number.isInteger(value) && value >= -2 && value <= 2
}

/** 读取槽位里玩家写入的覆盖档位（缺省返回 0，用于旧接口；职责相关请用 effectivePreferenceValue）。 */
export function preferenceValue(prefs: SlotActionPreferences | undefined, key: PreferenceKey): PreferenceLevel {
  const raw = prefs?.[key]
  return isPreferenceLevel(raw) ? raw : 0
}

export function preferenceLevelLabel(key: PreferenceKey, level: PreferenceLevel): string {
  return PREFERENCE_META[key].levelLabels?.[level] ?? PREFERENCE_LEVEL_LABELS[level]
}

/** 清洗槽位覆盖：只保留合法键与 -2..2 整数档位。0 也保留（表示把职责默认改回「普通」）。 */
export function normalizeSlotPreferences(raw: unknown, isGk: boolean): SlotActionPreferences | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const allowed = new Set<string>(preferenceKeysFor(isGk))
  const out: SlotActionPreferences = {}
  let count = 0
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!allowed.has(key) || !isPreferenceLevel(value)) continue
    out[key as PreferenceKey] = value
    count++
  }
  return count > 0 ? out : undefined
}

export function validateSlotPreferencesObject(
  raw: unknown,
  isGk: boolean,
  slotLabel = '该槽位',
): { ok: boolean; value?: SlotActionPreferences; errors: string[] } {
  if (raw === undefined || raw === null) return { ok: true, errors: [] }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: [`${slotLabel} 的行动偏好必须是键值对象`] }
  }
  const allowed = new Set<string>(preferenceKeysFor(isGk))
  const errors: string[] = []
  const out: SlotActionPreferences = {}
  let count = 0
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!allowed.has(key)) {
      errors.push(`${slotLabel} 不支持行动偏好项：${key}`)
      continue
    }
    if (!isPreferenceLevel(value)) {
      errors.push(`${slotLabel} 的 ${key} 必须是 -2 到 2 的整数档位`)
      continue
    }
    out[key as PreferenceKey] = value
    count++
  }
  return errors.length ? { ok: false, errors } : { ok: true, value: count > 0 ? out : undefined, errors: [] }
}

export function validateLineupSlotPreferences(
  raw: unknown,
  formationId: FormationId,
): { ok: boolean; value?: Partial<Record<string, SlotActionPreferences>>; errors: string[] } {
  if (raw === undefined || raw === null) return { ok: true, errors: [] }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['slotPreferences 必须是槽位行动偏好映射对象'] }
  }
  const formation = FORMATIONS[formationId]
  if (!formation) return { ok: false, errors: [`未知阵型：${formationId}`] }
  const slotMap = new Map(formation.slots.map((slot) => [slot.id, slot]))
  const errors: string[] = []
  const out: Partial<Record<string, SlotActionPreferences>> = {}
  let count = 0
  for (const [slotId, entry] of Object.entries(raw as Record<string, unknown>)) {
    const slot = slotMap.get(slotId)
    if (!slot) {
      errors.push(`行动偏好包含不在当前阵型中的槽位：${slotId}`)
      continue
    }
    const checked = validateSlotPreferencesObject(entry, slot.position === 'GK', `槽位 ${slotId}`)
    if (!checked.ok) {
      errors.push(...checked.errors)
      continue
    }
    if (checked.value) {
      out[slotId] = checked.value
      count++
    }
  }
  return errors.length ? { ok: false, errors } : { ok: true, value: count > 0 ? out : undefined, errors: [] }
}

/**
 * 玩家相对职责默认改过几项。传入职责时只数该职责生效、且与默认不同的键；
 * 不传职责（旧调用）时数所有非 0 覆盖。
 */
export function countCustomPreferences(prefs: SlotActionPreferences | undefined, isGk = false, role?: RoleId | string): number {
  if (!prefs) return 0
  if (role !== undefined && isRoleId(role)) {
    let count = 0
    for (const key of rolePreferenceKeys(role, isGk)) {
      const raw = prefs[key]
      if (isPreferenceLevel(raw) && effectivePreferenceValue(role, prefs, key) !== roleDefaultPreference(role, key)) count++
    }
    return count
  }
  let count = 0
  for (const key of preferenceKeysFor(isGk)) {
    if (preferenceValue(prefs, key) !== 0) count++
  }
  return count
}

export function summarizeSlotPreferences(prefs: SlotActionPreferences | undefined, isGk = false, role?: RoleId | string): string {
  if (!prefs) return ''
  const parts: string[] = []
  if (role !== undefined && isRoleId(role)) {
    for (const key of rolePreferenceKeys(role, isGk)) {
      if (!isPreferenceLevel(prefs[key])) continue
      const level = effectivePreferenceValue(role, prefs, key)
      if (level !== roleDefaultPreference(role, key)) parts.push(`${preferenceLabel(key, role)}:${preferenceLevelLabel(key, level)}`)
    }
    return parts.join(' · ')
  }
  for (const key of preferenceKeysFor(isGk)) {
    const level = preferenceValue(prefs, key)
    if (level !== 0) parts.push(`${PREFERENCE_META[key].label}:${preferenceLevelLabel(key, level)}`)
  }
  return parts.join(' · ')
}

/** 当前槽位与哪个快捷模板一致（按职责生效后的最终档位比较）。 */
export function matchingPreferencePresetId(prefs: SlotActionPreferences | undefined, isGk: boolean, role?: RoleId | string): string | null {
  const keys = role !== undefined && isRoleId(role) ? rolePreferenceKeys(role, isGk) : preferenceKeysFor(isGk)
  const valueOf = (source: SlotActionPreferences | undefined, key: PreferenceKey): PreferenceLevel =>
    role !== undefined && isRoleId(role) ? effectivePreferenceValue(role, source, key) : preferenceValue(source, key)
  for (const preset of preferencePresetsFor(isGk, role)) {
    if (keys.every((key) => valueOf(prefs, key) === valueOf(preset.values, key))) return preset.id
  }
  return null
}

export function cloneSlotPreferencesMap(
  source: Partial<Record<string, SlotActionPreferences>> | undefined,
): Partial<Record<string, SlotActionPreferences>> | undefined {
  if (!source) return undefined
  const out: Partial<Record<string, SlotActionPreferences>> = {}
  let count = 0
  for (const [slotId, entry] of Object.entries(source)) {
    if (!entry) continue
    const clean: SlotActionPreferences = {}
    let inner = 0
    for (const [k, v] of Object.entries(entry)) {
      if (isPreferenceLevel(v)) {
        clean[k as PreferenceKey] = v
        inner++
      }
    }
    if (inner > 0) {
      out[slotId] = clean
      count++
    }
  }
  return count > 0 ? out : undefined
}
