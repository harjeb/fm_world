import type { ChemistryBondEffectId, ChemistryBondTier, PairChemistry, PairChemistryBond, Player, RoleId } from './types.ts'
import { ROLES, ROLES_BY_POSITION } from './data/roles.ts'

/** 单名球员场上同时最多激活的默契技能条数（支持手动锁定 1–3 条）。 */
export const CHEMISTRY_MAX_ACTIVE_BONDS = 3

/** 单次动作触发多条同类默契技时的最高叠加百分比上限。 */
export const CHEMISTRY_SINGLE_TRIGGER_MAX_PCT = 20.0

/** 默契技三档触发阈值（50% 觉醒 / 80% 进阶 / 100% 圆满）。 */
export const CHEMISTRY_BOND_THRESHOLDS: Readonly<Record<ChemistryBondTier, number>> = {
  1: 50,
  2: 80,
  3: 100,
}

/** 三档随机百分比区间（保留 1 位小数）。 */
export const CHEMISTRY_BOND_PCT_RANGES: Readonly<Record<ChemistryBondTier, readonly [number, number]>> = {
  1: [1.0, 3.0],
  2: [4.0, 8.0],
  3: [6.0, 13.0],
}

export type ChemistryEffectMeta = {
  id: ChemistryBondEffectId
  defaultLabel: string
  condition: string
  desc: string
}

/** 16 种像技能书一样带明确触发条件的双人默契机制。 */
export const CHEMISTRY_EFFECT_META: Record<ChemistryBondEffectId, ChemistryEffectMeta> = {
  through_feed: {
    id: 'through_feed',
    defaultLabel: '直塞喂饼',
    condition: '两人向前直塞连线 / 搭档在进攻半场时的禁区终结',
    desc: '穿透直塞成功率与禁区良机终结威胁',
  },
  one_two_wall: {
    id: 'one_two_wall',
    defaultLabel: '撞墙二过一',
    condition: '20m 内短传互传 / 搭档 16m 内协应时的盘带摆脱',
    desc: '短传避拦截与小范围盘带摆脱成功率',
  },
  first_time_finish: {
    id: 'first_time_finish',
    defaultLabel: '一脚定音',
    condition: '搭档在进攻半场配合时禁区内起脚',
    desc: '禁区射正与破门威胁',
  },
  long_launch: {
    id: 'long_launch',
    defaultLabel: '断球快发',
    condition: '两人长传/20m+ 纵深连线与快攻终结',
    desc: '纵深长传精度与快攻起脚威胁',
  },
  cutback_strike: {
    id: 'cutback_strike',
    defaultLabel: '倒三角杀手',
    condition: '边路/底线向中路禁区回敲或传中连线',
    desc: '倒三角传球精度与禁区抢点终结',
  },
  aerial_link: {
    id: 'aerial_link',
    defaultLabel: '头球摆渡',
    condition: '高空球/传中找搭档及进攻头球争顶攻门',
    desc: '高球落点、进攻争顶与头球攻门威胁',
  },
  hold_layoff: {
    id: 'hold_layoff',
    defaultLabel: '背身回敲',
    condition: '前场受贴身逼抢时短传回做与护球摆脱',
    desc: '抗压做球成功率与受压推进稳定性',
  },
  flank_drive: {
    id: 'flank_drive',
    defaultLabel: '边路强突',
    condition: '搭档 18m 内同侧呼应时的边路/肋部盘带',
    desc: '边肋一对一盘带突破成功率',
  },
  box_decoy: {
    id: 'box_decoy',
    defaultLabel: '双锋牵制',
    condition: '两人同时压入进攻三区时的起脚射门',
    desc: '降低对手封堵概率并提升破门威胁',
  },
  counter_press: {
    id: 'counter_press',
    defaultLabel: '中路合围',
    condition: '中前场 18m 内协同逼抢与二点球争夺',
    desc: '反抢断球与二点球争抢成功率',
  },
  cover_tackle: {
    id: 'cover_tackle',
    defaultLabel: '上抢兜底',
    condition: '防守半场同场协防时的对抗抢断',
    desc: '干净断球成功率提升并降低犯规风险',
  },
  aerial_wall: {
    id: 'aerial_wall',
    defaultLabel: '防空双塔',
    condition: '本方防线同场防守高空球与传中争顶',
    desc: '防守端高空解围争顶胜率',
  },
  box_block: {
    id: 'box_block',
    defaultLabel: '禁区铁壁',
    condition: '本方防守三区联防封堵与门将 12m 内近射扑救',
    desc: '禁区防守、封堵射门与近射扑救反应',
  },
  offside_cut: {
    id: 'offside_cut',
    defaultLabel: '造越位陷阱',
    condition: '防线/后腰同场拦截对手直塞与身后长传',
    desc: '对手穿透球抢截与防线二点球控制',
  },
  press_buildup: {
    id: 'press_buildup',
    defaultLabel: '破逼抢出球',
    condition: '本方半场遭遇高位逼抢时互相出球',
    desc: '后场抗压短传/长传出球成功率',
  },
  clutch_link: {
    id: 'clutch_link',
    defaultLabel: '绝杀连线',
    condition: '70 分钟后或比分胶着/落后/领先关键阶段',
    desc: '关键时段传接、终结与门将扑救稳定性',
  },
}

export type RolePairBondVariant = {
  id: string
  effectId: ChemistryBondEffectId
  label: string
  condition: string
  desc: string
}

/** 21 个职责小类各自最贴合足球逻辑的 4 种默认机制偏好池。 */
const ROLE_EFFECT_POOLS: Record<RoleId, readonly [ChemistryBondEffectId, ChemistryBondEffectId, ChemistryBondEffectId, ChemistryBondEffectId]> = {
  gk_line: ['box_block', 'aerial_wall', 'press_buildup', 'clutch_link'],
  gk_sweeper: ['press_buildup', 'offside_cut', 'long_launch', 'box_block'],
  cb_stopper: ['cover_tackle', 'aerial_wall', 'box_block', 'counter_press'],
  cb_cover: ['cover_tackle', 'offside_cut', 'box_block', 'aerial_wall'],
  cb_ball: ['press_buildup', 'long_launch', 'offside_cut', 'cover_tackle'],
  w_winger: ['flank_drive', 'cutback_strike', 'aerial_link', 'one_two_wall'],
  w_support: ['one_two_wall', 'cutback_strike', 'counter_press', 'press_buildup'],
  w_inside: ['flank_drive', 'cutback_strike', 'first_time_finish', 'box_decoy'],
  w_back: ['cover_tackle', 'press_buildup', 'cutback_strike', 'offside_cut'],
  w_cover_back: ['cover_tackle', 'box_block', 'offside_cut', 'press_buildup'],
  w_wingback: ['cutback_strike', 'flank_drive', 'counter_press', 'cover_tackle'],
  cm_organizer: ['through_feed', 'one_two_wall', 'press_buildup', 'clutch_link'],
  cm_destroyer: ['counter_press', 'cover_tackle', 'offside_cut', 'long_launch'],
  cm_box2box: ['counter_press', 'first_time_finish', 'one_two_wall', 'clutch_link'],
  cm_regista: ['long_launch', 'press_buildup', 'through_feed', 'offside_cut'],
  cm_mezzala: ['flank_drive', 'through_feed', 'one_two_wall', 'first_time_finish'],
  ss_shadow: ['first_time_finish', 'one_two_wall', 'through_feed', 'box_decoy'],
  st_finisher: ['first_time_finish', 'through_feed', 'box_decoy', 'clutch_link'],
  st_target: ['aerial_link', 'hold_layoff', 'box_decoy', 'first_time_finish'],
  st_runner: ['through_feed', 'long_launch', 'box_decoy', 'first_time_finish'],
  st_pressing: ['counter_press', 'hold_layoff', 'first_time_finish', 'clutch_link'],
}

type CuratedDef = {
  id: string
  effectId: ChemistryBondEffectId
  label: string
  condition?: string
  desc?: string
}

const pairRoleKey = (a: RoleId, b: RoleId): string => (a <= b ? `${a}|${b}` : `${b}|${a}`)

/** 高频经典职责小类组合的专属命名默契技能（每组 4 种，同职责对不同搭档随机抽取）。 */
const CURATED_ROLE_PAIRS: Record<string, readonly CuratedDef[]> = {
  // 游弋影锋 × 防守中场
  [pairRoleKey('cm_destroyer', 'ss_shadow')]: [
    { id: 'counter_lance', effectId: 'long_launch', label: '断球快发', condition: '防守中场断球后纵深长传找影锋与快攻终结' },
    { id: 'central_wall', effectId: 'one_two_wall', label: '撞墙二过一', condition: '两人 20m 内中路短传撞墙与第一步摆脱' },
    { id: 'mid_squeeze', effectId: 'counter_press', label: '中路合围', condition: '两人在中前场 18m 内协同逼抢与二点反抢' },
    { id: 'comeback_anchor', effectId: 'clutch_link', label: '逆风兜底', condition: '70 分钟后或比分落后时两人传接与抗压终结' },
  ],
  // 游弋影锋 × 节拍器
  [pairRoleKey('cm_regista', 'ss_shadow')]: [
    { id: 'between_lines', effectId: 'through_feed', label: '线间直塞', condition: '节拍器送出穿透直塞找线间游弋影锋与起脚' },
    { id: 'tempo_wall', effectId: 'one_two_wall', label: '节拍撞墙', condition: '中前场短传洗球与小范围摆脱' },
    { id: 'deep_launch', effectId: 'long_launch', label: '远程制导', condition: '后场/中圈长传找前插影锋并完成终结' },
    { id: 'late_dagger', effectId: 'clutch_link', label: '绝杀节拍', condition: '70 分钟后关键时段传切与破门威胁' },
  ],
  // 游弋影锋 × 组织中场
  [pairRoleKey('cm_organizer', 'ss_shadow')]: [
    { id: 'double_ten', effectId: 'one_two_wall', label: '双核穿花', condition: '双核 20m 内连续短传渗透与盘带摆脱' },
    { id: 'pocket_strike', effectId: 'first_time_finish', label: '弧顶连击', condition: '组织中场配合下影锋禁区内果断终结' },
    { id: 'scalpel_link', effectId: 'through_feed', label: '直塞穿插', condition: '前场穿透直塞与禁区空位起脚' },
    { id: 'twin_threat', effectId: 'box_decoy', label: '肋部牵制', condition: '双核压入进攻三区相互拉扯防线封堵' },
  ],
  // 游弋影锋 × 支点前锋
  [pairRoleKey('ss_shadow', 'st_target')]: [
    { id: 'knockdown_strike', effectId: 'aerial_link', label: '摆渡二点', condition: '支点高空争顶摆渡与影锋抢点头球/跟进' },
    { id: 'wall_layoff', effectId: 'hold_layoff', label: '背身回敲', condition: '支点受贴身压迫短传回做影锋打门' },
    { id: 'box_overload', effectId: 'box_decoy', label: '禁区双煞', condition: '双前锋同时压入进攻三区降低封堵率并提升射门威胁' },
    { id: 'one_touch_combo', effectId: 'first_time_finish', label: '禁区一脚', condition: '两人禁区前沿配合后不停球直接起脚' },
  ],
  // 终结前锋 × 组织中场
  [pairRoleKey('cm_organizer', 'st_finisher')]: [
    { id: 'scalpel_through', effectId: 'through_feed', label: '手术刀喂饼', condition: '组织中场直塞穿透防线与前锋单刀/禁区终结' },
    { id: 'one_touch_kill', effectId: 'first_time_finish', label: '一脚定音', condition: '前锋接组织中场传球后禁区内不停球终结' },
    { id: 'far_post_lob', effectId: 'aerial_link', label: '后点弧线', condition: '中场挑传/传中禁区与前锋高空抢点攻门' },
    { id: 'clutch_finish', effectId: 'clutch_link', label: '绝杀连线', condition: '70 分钟后关键时段喂饼与终结威胁' },
  ],
  // 跑位前锋 × 节拍器
  [pairRoleKey('cm_regista', 'st_runner')]: [
    { id: 'over_the_top', effectId: 'long_launch', label: '过顶长传', condition: '节拍器大范围长传打身后与跑位前锋快攻终结' },
    { id: 'offside_breaker', effectId: 'through_feed', label: '反越位闪击', condition: '穿透直塞撕开防线与单刀冷静终结' },
    { id: 'transition_arrow', effectId: 'first_time_finish', label: '转换利箭', condition: '快攻推进至禁区内的直接起脚终结' },
    { id: 'late_sprint', effectId: 'clutch_link', label: '末段冲刺', condition: '70 分钟后关键时段反击连线与破门' },
  ],
  // 支点前锋 × 跑位前锋
  [pairRoleKey('st_runner', 'st_target')]: [
    { id: 'big_small', effectId: 'aerial_link', label: '一高一快', condition: '支点高空争顶摆渡与锋线高球进攻' },
    { id: 'hold_release', effectId: 'hold_layoff', label: '背身回敲', condition: '支点受贴身压迫护球回做给跑位前锋' },
    { id: 'twin_striker', effectId: 'box_decoy', label: '双锋牵制', condition: '双前锋同处进攻三区牵制中卫封堵并提升终结' },
    { id: 'counter_pair', effectId: 'through_feed', label: '反击双箭', condition: '双前锋前场直塞连线与禁区良机终结' },
  ],
  // 内切边锋 × 进攻翼卫
  [pairRoleKey('w_inside', 'w_wingback')]: [
    { id: 'overlap_corridor', effectId: 'cutback_strike', label: '走廊套边', condition: '边路套上倒三角/传中连线肋部内切终结' },
    { id: 'halfspace_cut', effectId: 'flank_drive', label: '边路强突', condition: '两人同侧 18m 内呼应时的边肋盘带强突' },
    { id: 'flank_wall', effectId: 'one_two_wall', label: '边肋二过一', condition: '边路与肋部 20m 内快速撞墙配合' },
    { id: 'flank_press', effectId: 'counter_press', label: '边路反抢', condition: '丢球后两人在边路 18m 内协同反抢断球' },
  ],
  // 突击边路 × 边后卫
  [pairRoleKey('w_back', 'w_winger')]: [
    { id: 'wing_highway', effectId: 'flank_drive', label: '边路走廊', condition: '边卫支援下边锋 18m 内一对一高速强突' },
    { id: 'cutback_feed', effectId: 'cutback_strike', label: '倒三角杀手', condition: '下底倒三角/边路传中连线禁区终结' },
    { id: 'cover_and_go', effectId: 'cover_tackle', label: '边路协防', condition: '回防本方半场时边路干净断球与协防' },
    { id: 'buildup_wing', effectId: 'press_buildup', label: '边路破逼抢', condition: '本方半场受压时边路安全出球' },
  ],
  // 内切边锋 × 肋部前腰
  [pairRoleKey('cm_mezzala', 'w_inside')]: [
    { id: 'halfspace_duo', effectId: 'flank_drive', label: '半空间双刃', condition: '两人在肋部 18m 内呼应盘带内切突破' },
    { id: 'rib_through', effectId: 'through_feed', label: '肋部直塞', condition: '肋部穿透直塞连线与禁区内终结' },
    { id: 'box_cut_in', effectId: 'first_time_finish', label: '内切一脚', condition: '肋部配合后禁区内快速起脚兜射' },
    { id: 'quick_combo', effectId: 'one_two_wall', label: '肋部撞墙', condition: '20m 内短传撞墙撕开边中结合部' },
  ],
  // 上抢中卫 × 拖后中卫
  [pairRoleKey('cb_cover', 'cb_stopper')]: [
    { id: 'step_and_sweep', effectId: 'cover_tackle', label: '上抢兜底', condition: '本方半场上抢对抗与补位干净断球（降犯规）' },
    { id: 'aerial_fortress', effectId: 'aerial_wall', label: '防空双塔', condition: '防守高空球与对手传中争顶解围' },
    { id: 'iron_curtain', effectId: 'box_block', label: '禁区铁壁', condition: '本方防守三区联防封堵对手射门' },
    { id: 'offside_line', effectId: 'offside_cut', label: '造越位陷阱', condition: '拦截对手直塞与身后长传渗透' },
  ],
  // 拖后中卫 × 内收边卫
  [pairRoleKey('cb_cover', 'w_cover_back')]: [
    { id: 'back_three_shift', effectId: 'box_block', label: '三中卫铁壁', condition: '内收联防本方禁区与封堵射门' },
    { id: 'channel_lock', effectId: 'offside_cut', label: '肋部封线', condition: '拦截对手打肋部身后的直塞与长传' },
    { id: 'recovery_pair', effectId: 'cover_tackle', label: '联防回追', condition: '防守半场协防干净断球并降低犯规' },
    { id: 'back_buildup', effectId: 'press_buildup', label: '防线稳出球', condition: '本方半场受高位逼抢时稳健出球' },
  ],
  // 出球中卫 × 清道夫门将
  [pairRoleKey('cb_ball', 'gk_sweeper')]: [
    { id: 'build_from_back', effectId: 'press_buildup', label: '破逼抢出球', condition: '本方半场受高位逼抢时门卫互相安全出球' },
    { id: 'last_line_trust', effectId: 'box_block', label: '门线协防', condition: '对手 12m 内近射/单刀时门将扑救与中卫封堵' },
    { id: 'high_line_sweep', effectId: 'offside_cut', label: '出击扫荡', condition: '拦截对手身后长传与防线二点球抢断' },
    { id: 'clean_sheet_vow', effectId: 'clutch_link', label: '零封守望', condition: '70 分钟后或领先时门将扑救与防线出球稳定' },
  ],
  // 防守中场 × 前插中场
  [pairRoleKey('cm_box2box', 'cm_destroyer')]: [
    { id: 'double_pivot', effectId: 'counter_press', label: '双后腰合围', condition: '中前场 18m 内协同逼抢与二点反抢' },
    { id: 'shield_cover', effectId: 'cover_tackle', label: '中路兜底', condition: '防守半场中路干净抢断与协防' },
    { id: 'box_crash', effectId: 'first_time_finish', label: '护航后插', condition: '后插进入禁区起脚终结威胁提升' },
    { id: 'late_engine', effectId: 'clutch_link', label: '末段铁肺', condition: '70 分钟后中场拼抢与关键传射稳定' },
  ],
  // 防守中场 × 节拍器
  [pairRoleKey('cm_destroyer', 'cm_regista')]: [
    { id: 'bodyguard_maestro', effectId: 'press_buildup', label: '护法出球', condition: '本方半场受压时防线身前稳健出球' },
    { id: 'win_and_switch', effectId: 'long_launch', label: '断球转移', condition: '断球后大范围长传转移发起反击' },
    { id: 'anchor_screen', effectId: 'offside_cut', label: '弧顶封线', condition: '拦截对手中路直塞与长传渗透' },
    { id: 'deep_shield', effectId: 'cover_tackle', label: '双腰屏障', condition: '防守半场中路协防干净断球' },
  ],
}

/**
 * 返回任意一对职责小类 `(roleA, roleB)` 的 4 种可选「双人默契技能」池。
 */
export function rolePairVariants(roleA: RoleId, roleB: RoleId): RolePairBondVariant[] {
  const key = pairRoleKey(roleA, roleB)
  const curated = CURATED_ROLE_PAIRS[key]
  if (curated) {
    return curated.map(item => {
      const meta = CHEMISTRY_EFFECT_META[item.effectId]
      return {
        id: item.id,
        effectId: item.effectId,
        label: item.label,
        condition: item.condition ?? meta.condition,
        desc: item.desc ?? meta.desc,
      }
    })
  }
  // 从两个小类各自的机制偏好池中交错抽取 4 种不重复的机制，保证零重复且高度贴合双方职责。
  const poolA = ROLE_EFFECT_POOLS[roleA]
  const poolB = ROLE_EFFECT_POOLS[roleB]
  const merged: ChemistryBondEffectId[] = []
  for (let i = 0; i < 4; i++) {
    if (!merged.includes(poolA[i])) merged.push(poolA[i])
    if (!merged.includes(poolB[i])) merged.push(poolB[i])
  }
  const chosen = merged.slice(0, 4)
  const sameRole = roleA === roleB
  return chosen.map((effectId, idx) => {
    const meta = CHEMISTRY_EFFECT_META[effectId]
    const label = sameRole ? `双${ROLES[roleA].label}·${meta.defaultLabel}` : meta.defaultLabel
    return {
      id: `auto_${effectId}_${idx}`,
      effectId,
      label,
      condition: meta.condition,
      desc: meta.desc,
    }
  })
}

export function chemistryBondTierFor(value: number): ChemistryBondTier | 0 {
  if (value >= CHEMISTRY_BOND_THRESHOLDS[3]) return 3
  if (value >= CHEMISTRY_BOND_THRESHOLDS[2]) return 2
  if (value >= CHEMISTRY_BOND_THRESHOLDS[1]) return 1
  return 0
}

/** 保留 1 位小数，在目标档位区间内随机抽值；升级时严格高于上一档数值。 */
export function rollChemistryBondPct(tier: ChemistryBondTier, prevPct = 0, rng: () => number = Math.random): number {
  const [minPct, maxPct] = CHEMISTRY_BOND_PCT_RANGES[tier]
  const minTenths = Math.min(Math.round(maxPct * 10), Math.max(Math.round(minPct * 10), Math.round(prevPct * 10) + 1))
  const maxTenths = Math.round(maxPct * 10)
  const span = Math.max(0, maxTenths - minTenths)
  const rolled = minTenths + Math.floor(Math.min(0.999999, Math.max(0, rng())) * (span + 1))
  return Math.round(rolled) / 10
}

/** 根据字符串生成确定性 [0, 1) 伪随机序列（用于旧存档补发或无状态回退）。 */
export function seededUnitRng(seedText: string): () => number {
  let h = 2166136261 >>> 0
  for (let i = 0; i < seedText.length; i++) {
    h ^= seedText.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return () => {
    h = (h + 0x6d2b79f5) >>> 0
    let t = Math.imul(h ^ (h >>> 15), 1 | h)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 当没有显式首发职责时，按球员最高熟练位置推算默认主职责小类。 */
export function inferPlayerPrimaryRole(player: Pick<Player, 'positions'> | undefined): RoleId {
  if (!player) return 'cm_organizer'
  let bestPos: keyof Player['positions'] = 'CM'
  let bestVal = -1
  for (const pos of ['GK', 'CB', 'W', 'CM', 'ST'] as const) {
    const val = player.positions[pos] ?? 0
    if (val > bestVal) {
      bestVal = val
      bestPos = pos
    }
  }
  return ROLES_BY_POSITION[bestPos][0]
}

/**
 * 按当前默契值演进一对球员的默契技：
 * - `< 50`：未觉醒
 * - 首次 `>= 50`：按当时职责小类组合池随机抽 1 种技能机制并永久绑定，同时抽当前档位百分比
 * - 跨过 `80` / `100`：保留原技能机制与职责，升级档位并重摇更高百分比（保底严格递增）
 */
export function evolvePairChemistryBond(
  pair: PairChemistry,
  value: number,
  roles: [RoleId, RoleId],
  rng: () => number = Math.random,
): boolean {
  const targetTier = chemistryBondTierFor(value)
  if (targetTier === 0) return false
  // 兼容旧版属性草稿结构（缺少 effectId 时重建为新技能结构）
  if (!pair.bond || !pair.bond.effectId) {
    const variants = rolePairVariants(roles[0], roles[1])
    const picked = variants[Math.floor(Math.min(0.999999, Math.max(0, rng())) * variants.length)]
    let pct = 0
    for (let t = 1 as ChemistryBondTier; t <= targetTier; t = (t + 1) as ChemistryBondTier) {
      pct = rollChemistryBondPct(t, pct, rng)
    }
    pair.bond = {
      roles: [roles[0], roles[1]],
      variantId: picked.id,
      effectId: picked.effectId,
      label: picked.label,
      condition: picked.condition,
      desc: picked.desc,
      tier: targetTier,
      pct,
    }
    return true
  }
  if (targetTier > pair.bond.tier) {
    let pct = pair.bond.pct
    for (let t = (pair.bond.tier + 1) as ChemistryBondTier; t <= targetTier; t = (t + 1) as ChemistryBondTier) {
      pct = rollChemistryBondPct(t, pct, rng)
    }
    pair.bond = { ...pair.bond, tier: targetTier, pct }
    return true
  }
  return false
}

/** 校验并裁剪客户端/存档中的手动锁定表（每人最多锁定 3 个搭档、去重、禁自锁）。 */
export function sanitizeChemistryLocks(
  locks: Record<string, string[]> | undefined,
  validPlayerIds?: ReadonlySet<string>,
): Record<string, string[]> | undefined {
  if (!locks || typeof locks !== 'object') return undefined
  const out: Record<string, string[]> = {}
  for (const [playerId, rawPartners] of Object.entries(locks)) {
    if (!playerId || !Array.isArray(rawPartners)) continue
    if (validPlayerIds && !validPlayerIds.has(playerId)) continue
    const clean: string[] = []
    for (const partnerId of rawPartners) {
      if (typeof partnerId !== 'string' || !partnerId || partnerId === playerId) continue
      if (clean.includes(partnerId)) continue
      clean.push(partnerId)
      if (clean.length >= CHEMISTRY_MAX_ACTIVE_BONDS) break
    }
    if (clean.length) out[playerId] = clean
  }
  return Object.keys(out).length ? out : undefined
}

/** 切换某名球员对指定搭档的手动锁定状态（最多锁定 3 个）。 */
export function toggleChemistryLock(
  owner: { chemistryLocks?: Record<string, string[]> },
  playerId: string,
  partnerId: string,
): { ok: boolean; locked: boolean; count: number; error?: string } {
  if (!playerId || !partnerId || playerId === partnerId) {
    return { ok: false, locked: false, count: 0, error: '无效的搭档' }
  }
  const current = [...(owner.chemistryLocks?.[playerId] ?? [])]
  const idx = current.indexOf(partnerId)
  if (idx >= 0) {
    current.splice(idx, 1)
    if (current.length) {
      owner.chemistryLocks = { ...(owner.chemistryLocks ?? {}), [playerId]: current }
    } else if (owner.chemistryLocks) {
      const next = { ...owner.chemistryLocks }
      delete next[playerId]
      owner.chemistryLocks = Object.keys(next).length ? next : undefined
    }
    return { ok: true, locked: false, count: current.length }
  }
  if (current.length >= CHEMISTRY_MAX_ACTIVE_BONDS) {
    return { ok: false, locked: false, count: current.length, error: `每名球员最多手动锁定 ${CHEMISTRY_MAX_ACTIVE_BONDS} 个默契搭档` }
  }
  current.push(partnerId)
  owner.chemistryLocks = { ...(owner.chemistryLocks ?? {}), [playerId]: current }
  return { ok: true, locked: true, count: current.length }
}

export type ActivePlayerBond = {
  partnerId: string
  bond: PairChemistryBond
  effectId: ChemistryBondEffectId
  pct: number
  locked: boolean
  score: number
}

/**
 * 为指定球员从当前在场队友中选出最多 3 条生效默契技：
 * 1) 优先按手动锁定顺序激活在场且已觉醒的搭档（最多 3 条）；
 * 2) 若不足 3 条，剩余空槽按生效百分比降序（同分按默契度、搭档 ID）自动补齐。
 */
export function selectActiveChemistryBonds(
  playerId: string,
  onPitchMateIds: readonly string[],
  scores: Readonly<Record<string, number>> | undefined,
  bonds: Readonly<Record<string, PairChemistryBond>> | undefined,
  locks: Readonly<Record<string, readonly string[]>> | undefined,
  keyOf: (a: string, b: string) => string,
): ActivePlayerBond[] {
  if (!bonds) return []
  const lockList = locks?.[playerId] ?? []
  const lockIndex = new Map<string, number>()
  for (let i = 0; i < lockList.length && i < CHEMISTRY_MAX_ACTIVE_BONDS; i++) {
    lockIndex.set(lockList[i], i)
  }
  const candidates: ActivePlayerBond[] = []
  for (const mateId of onPitchMateIds) {
    if (!mateId || mateId === playerId) continue
    const key = keyOf(playerId, mateId)
    const bond = bonds[key]
    if (!bond || !bond.effectId || !(bond.pct > 0)) continue
    candidates.push({
      partnerId: mateId,
      bond,
      effectId: bond.effectId,
      pct: bond.pct,
      locked: lockIndex.has(mateId),
      score: scores?.[key] ?? CHEMISTRY_BOND_THRESHOLDS[bond.tier],
    })
  }
  candidates.sort((x, y) => {
    const lx = lockIndex.get(x.partnerId)
    const ly = lockIndex.get(y.partnerId)
    if (lx !== undefined || ly !== undefined) {
      if (lx === undefined) return 1
      if (ly === undefined) return -1
      return lx - ly
    }
    return y.pct - x.pct || y.score - x.score || (x.partnerId < y.partnerId ? -1 : 1)
  })
  return candidates.slice(0, CHEMISTRY_MAX_ACTIVE_BONDS)
}

/** 计算单次动作中匹配指定机制集合的激活默契技总百分比（保留 1 位小数，受单次触发软上限约束）。 */
export function sumMatchingBondPct(
  activeBonds: readonly ActivePlayerBond[],
  effectIds: readonly ChemistryBondEffectId[],
  partnerFilter?: (partnerId: string) => boolean,
): number {
  let sum = 0
  for (const item of activeBonds) {
    if (!effectIds.includes(item.effectId)) continue
    if (partnerFilter && !partnerFilter(item.partnerId)) continue
    sum += item.pct
  }
  if (!(sum > 0)) return 0
  return Math.min(CHEMISTRY_SINGLE_TRIGGER_MAX_PCT, Math.round(sum * 10) / 10)
}
