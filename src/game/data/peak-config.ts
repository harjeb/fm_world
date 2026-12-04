/** 巅峰之路的全局配置：所有玩家共用同一套关卡对手。 */
export const PEAK_ROAD_SEED = 0x5eed2026
export const PEAK_ROAD_VERSION = 1

/** 固定关卡的关数（1–100）；100 关首通后进入无尽之路。 */
export const PEAK_FIXED_STAGE_COUNT = 100
/** 无尽之路从第几关开始。 */
export const PEAK_ENDLESS_FIRST_STAGE = PEAK_FIXED_STAGE_COUNT + 1
export const PEAK_CHAPTER_SIZE = 10
export const PEAK_ENDLESS_CHAPTER_SIZE = PEAK_CHAPTER_SIZE

const BANDS: [from: number, to: number, startCa: number, endCa: number][] = [
  [1, 10, 350, 450],
  [11, 20, 450, 550],
  [21, 30, 550, 630],
  [31, 40, 630, 710],
  [41, 50, 710, 780],
  [51, 60, 780, 850],
  [61, 70, 850, 920],
  [71, 80, 920, 1000],
  [81, 90, 1000, 1135],
  [91, 99, 1150, 1270],
  [100, 100, 1300, 1300],
]

/**
 * 无尽之路（101 关起）的分段锚点，段内线性。100 关是 1300，之后按设计文档：
 * 101–140 每关 +5、141–160 +6、161–180 +5、181–189 +6、190 +10、191–194 +5、195–200 +6、201–220 +5，221 起封顶。
 */
const ENDLESS_BANDS: [from: number, to: number, startCa: number, endCa: number][] = [
  [100, 140, 1300, 1500],
  [140, 160, 1500, 1620],
  [160, 180, 1620, 1720],
  [180, 189, 1720, 1774],
  [189, 190, 1774, 1784],
  [190, 194, 1784, 1804],
  [194, 200, 1804, 1840],
  [200, 220, 1840, 1940],
]

/** 现有高强度校准支持的首发平均 CA 上限；221 关起在这个上限上靠技能与战术主题推进。 */
export const PEAK_ENDLESS_CA_CAP = 1940

/** 1 关起的目标首发平均 CA；段内线性、取整到 5（无尽段保留逐关整数增量）。 */
export function peakStageTargetCa(stage: number): number {
  const value = Math.max(1, Math.round(stage))
  if (value > PEAK_FIXED_STAGE_COUNT) {
    if (value >= 220) return PEAK_ENDLESS_CA_CAP
    for (const [from, to, startCa, endCa] of ENDLESS_BANDS) {
      if (value < from || value > to) continue
      if (from === to) return endCa
      return Math.round(startCa + ((endCa - startCa) * (value - from)) / (to - from))
    }
    return PEAK_ENDLESS_CA_CAP
  }
  for (const [from, to, startCa, endCa] of BANDS) {
    if (value < from || value > to) continue
    if (from === to) return endCa
    const ratio = startCa + ((endCa - startCa) * (value - from)) / (to - from)
    return Math.round(ratio / 5) * 5
  }
  return 1300
}

/** 关卡是否存在：1 关起无限延伸。 */
export function isPeakStageNumber(stage: unknown): stage is number {
  return typeof stage === 'number' && Number.isSafeInteger(stage) && stage >= 1
}

/** One continuous chapter index covers both fixed and endless stages. */
export function peakChapterOf(stage: number): number {
  return Math.floor((stage - 1) / PEAK_CHAPTER_SIZE) + 1
}

export function peakChapterFirstStage(chapter: number): number {
  return (chapter - 1) * PEAK_CHAPTER_SIZE + 1
}

export function peakPreviewThroughStage(cleared: number): number {
  return (peakChapterOf(cleared + 1) + 1) * PEAK_CHAPTER_SIZE
}

export function canPreviewPeakStage(stage: unknown, cleared: number): stage is number {
  return isPeakStageNumber(stage) && stage <= peakPreviewThroughStage(cleared)
}

/** 是否无尽关卡（101 关起）。 */
export function isEndlessPeakStage(stage: number): boolean {
  return Number.isFinite(stage) && Math.round(stage) >= PEAK_ENDLESS_FIRST_STAGE
}

/** 无尽关卡的章节号（101 起为第 1 章）。 */
export function peakEndlessChapter(stage: number): number {
  return Math.max(1, Math.floor((Math.round(stage) - PEAK_ENDLESS_FIRST_STAGE) / PEAK_ENDLESS_CHAPTER_SIZE) + 1)
}

/** 81–100 关固定国家队的序号（0 起）；其他关卡返回 -1。 */
export function nationalTeamIndexForStage(stage: number): number {
  return stage >= 81 && stage <= 100 ? stage - 81 : -1
}
