/**
 * `PesRules.pesBalanceVersion` 的数值表（opt-in，正式默认 PES 不启用）。
 *
 * 这个文件只放纯数字，不 import 任何东西，方便 `resolution.ts`（结算内核）和物理层共用同一份口径，
 * 也避免 src/game/match ↔ src/game/pes 之间出现运行时循环依赖。
 *
 * 启用方式：`new PesGame({ pesBalanceVersion: 1 })`（`PesEngine` / 测试 / 审计脚本显式传入）。
 * `GAME_RULES` / `NATIVE_RULES` 都不设置，所以正式默认比赛逐位保持原样。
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

/** 属性差 > knee 之后按 factor 软压缩，保证同水平镜像零漂移。 */
export interface SpreadTuning {
  knee: number
  factor: number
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
}

/**
 * `pesBalanceVersion: 1` 的冻结数值（训练基种子 670300 三路候选筛选后的唯一优胜组合 = Cand-C2）。
 *
 * 三条机制组全部落在 `this.contact` 生效的路径上（物理层运动能力 / 过人摆脱 / 结算内核机会与射正）：
 *   1. 运动能力高分段软上限（`ability.ts`）：评分 ≤45 逐位不变；45 以上按渐近曲线收敛（65: 0.890 → 0.794）；
 *   2. 过人摆脱连续化（`sim.ts`）：硬阈值 0.08 换成连续斜坡，并把追防减速窗口收敛（不再「双向拉开身位」）；
 *   3. 结算内核（`resolution.ts`）：近距禁区射门空间连续化（打破 `nearest > 6.5 && blockers === 0` 的 0/1 断崖）
 *      + 射正项以 42 为原点重新居中 + 传球 / 对抗属性差软压缩（|a − d| > 12 才生效，同水平镜像零漂移）。
 */
export const PES_BALANCE_V1: PesBalanceTuning = {
  ability: { from: 45, slopeMul: 0.55 },
  beat: {
    rampStart: 0.02,
    rampWidth: 0.18,
    burstBase: 0.12,
    burstGain: 0.30,
    slowBase: 0.10,
    slowGain: 0.24,
    slowMul: 0.6,
  },
  shotSpace: {
    tightNearest: 1.5,
    openNearest: 4.5,
    spaceFloor: 0.45,
    blockOpen: 1,
    blockStep: 0.45,
    blockFloor: 0.3,
    goalShare: 1,
    onTargetShare: 0.4,
  },
  shotAccuracy: { center: 42, slope: 0.0015, clamp: 0.06 },
  passSpread: { knee: 12, factor: 0.75 },
  duelSpread: { knee: 12, factor: 0.8 },
}

/** 版本号 → 数值表。未启用（undefined）返回 undefined，调用方走原逻辑。 */
export function pesBalanceTuning(version: 1 | undefined): PesBalanceTuning | undefined {
  return version === 1 ? PES_BALANCE_V1 : undefined
}
