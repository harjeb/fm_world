/**
 * PES 物理比赛引擎的统一平衡数值表。
 *
 * 这个文件只放纯数字，不 import 任何东西，方便 `resolution.ts`（结算内核）和物理层共用同一份口径，
 * 也避免 src/game/match ↔ src/game/pes 之间出现运行时循环依赖。
 */

/** 近距禁区射门空间曲线：把「有空间」的 0/1 断崖换成连续质量分。 */
export interface ShotSpaceTuning {
  /** 贴防距离（米）到这个值以下 = 完全受压。 */
  tightNearest: number
  /** 到该距离（米）视为完全不受压。 */
  openNearest: number
  /** 贴防距离对空间分的基础占比（其余由距离拉开）。 */
  spaceFloor: number
  /** 封堵人数为 0 时的封堵系数。 */
  blockOpen: number
  /** 每多一名封堵者的封堵系数衰减。 */
  blockStep: number
  /** 封堵系数下限。 */
  blockFloor: number
  /** 质量分对「禁区空位」进球基线的收敛比例（1 = 与 box_open 完全连续）。 */
  goalShare: number
  /** 质量分对射正基线的抬升比例。 */
  onTargetShare: number
}

/** 射正属性项的重新居中（原实现以 50 为原点，低评分恒吃惩罚）。 */
export interface ShotAccuracyTuning {
  center: number
  slope: number
  clamp: number
}

/** 属性差 > knee 之后按 factor（及可选渐近尺度）软压缩，保证同水平镜像零漂移。 */
export interface SpreadTuning {
  knee: number
  factor: number
  /** 超出 knee 之后的渐近尺度；防止真实高战力球队 30–60 分属性差滚成 8-0 / 9-0 惨案。 */
  asympScale?: number
}

/** 运动战射门技能叠加软上限：单技能全额保留，多技能同时触发时平滑递减。 */
export interface SkillStackCap {
  knee: number
  max: number
}

/** 运动能力高分段软上限。 */
export interface AbilitySoftCapTuning {
  /** 评分高于该值之后按渐近曲线收敛到 1.0（≤该值逐位不变）。 */
  from: number
  /** 软上限之上的斜率倍率（1 = 原斜率）。 */
  slopeMul: number
}

/** 过人摆脱窗口：硬阈值 0.08 换成连续斜坡。 */
export interface BeatTuning {
  /** beatEdge 连续斜坡起点（原实现是 0.08 硬阈值）。 */
  rampStart: number
  /** 斜坡宽度：beatEdge 从起点到起点 + 宽度，平滑升至满档。 */
  rampWidth: number
  /** 进攻方摆脱加速窗口基础秒数与满档增量。 */
  burstBase: number
  burstGain: number
  /** 防守方减速窗口基础秒数与满档增量（比加速窗口更短）。 */
  slowBase: number
  slowGain: number
  /** 防守方减速窗口相对加速窗口的收敛系数。 */
  slowMul: number
}

export interface PesBalanceTuning {
  /** 运动能力高分段软上限。 */
  ability: AbilitySoftCapTuning
  /** 过人摆脱窗口。 */
  beat: BeatTuning
  /** 近距禁区射门空间曲线；缺省 = 保留原来的 0/1 断崖。 */
  shotSpace?: ShotSpaceTuning
  /** 射正属性项；缺省 = 保留原来的 (precision − 50) × 0.002。 */
  shotAccuracy?: ShotAccuracyTuning
  /** 传球属性差软压缩；缺省 = 不压缩。 */
  passSpread?: SpreadTuning
  /** 对抗属性差软压缩；缺省 = 不压缩。 */
  duelSpread?: SpreadTuning
  /** 射门终结 vs 门将评分差软压缩；缺省 = 不压缩。 */
  shotSpread?: SpreadTuning
  /** 运动战多射门技能叠加软上限；缺省 = 不封顶。 */
  shotSkillCap?: { onTarget: SkillStackCap; goalGiven: SkillStackCap }
}

/**
 * 统一比赛引擎平衡数值（高分段软上限 + 过人摆脱连续化 + 禁区射门空间/射正校准 + 大差距软压缩 + 多技能叠加递减）。
 *
 * 经真实在线球队快照（欧冠/D1/D2 多档真实阵容、技能、默契、设施）实测校准：
 *   1. 运动能力高分段软上限（`ability.ts`）：评分 ≤45 保持线性；45 以上按渐近曲线收敛，抑制 1400+ CA 球队物理节奏失控；
 *   2. 过人摆脱连续化（`sim.ts`）：硬阈值换成连续斜坡并收敛摆脱加速/减速窗，抑制高评分边锋/前锋反复刷出单刀；
 *   3. 结算内核（`resolution.ts`）：近距禁区射门空间连续化 + 射正重居中 + 传球/对抗/射门大差距渐近软压缩
 *      + 运动战多射门技能叠加递减（单技能全额保留，避免 4–5 本射门书叠加压垮门将）。
 */
export const PES_BALANCE: PesBalanceTuning = {
  ability: { from: 45, slopeMul: 0.36 },
  beat: {
    rampStart: 0.04,
    rampWidth: 0.22,
    burstBase: 0.08,
    burstGain: 0.20,
    slowBase: 0.06,
    slowGain: 0.15,
    slowMul: 0.50,
  },
  shotSpace: {
    tightNearest: 1.5,
    openNearest: 4.5,
    spaceFloor: 0.28,
    blockOpen: 1,
    blockStep: 0.50,
    blockFloor: 0.22,
    goalShare: 0.50,
    onTargetShare: 0.20,
  },
  shotAccuracy: { center: 48, slope: 0.0011, clamp: 0.04 },
  passSpread: { knee: 10, factor: 0.65, asympScale: 14 },
  duelSpread: { knee: 10, factor: 0.68, asympScale: 13 },
  shotSpread: { knee: 10, factor: 0.70, asympScale: 18 },
  shotSkillCap: {
    onTarget: { knee: 0.032, max: 0.075 },
    goalGiven: { knee: 0.028, max: 0.065 },
  },
}
