import type { AITeam } from './types.ts'
import { PEAK_STAGES, type PeakStageDef } from './data/peak-stages.generated.ts'
import { frozenPveTeam } from './pve-content.ts'
import { PEAK_ENDLESS_FIRST_STAGE, isEndlessPeakStage, isPeakStageNumber, peakStageTargetCa } from './data/peak-config.ts'
import { buildEndlessPeakTeam, endlessPeakStageDef } from './data/peak-endless.ts'

export {
  PEAK_CHAPTER_SIZE,
  PEAK_ENDLESS_CA_CAP,
  PEAK_ENDLESS_CHAPTER_SIZE,
  PEAK_ENDLESS_FIRST_STAGE,
  PEAK_FIXED_STAGE_COUNT,
  PEAK_ROAD_SEED,
  PEAK_ROAD_VERSION,
  canPreviewPeakStage,
  isEndlessPeakStage,
  isPeakStageNumber,
  peakChapterFirstStage,
  peakChapterOf,
  peakEndlessChapter,
  peakPreviewThroughStage,
  peakStageTargetCa,
} from './data/peak-config.ts'

/** 固定关卡（1–100）的关数。无尽之路不设上限。 */
export const PEAK_STAGE_COUNT = PEAK_STAGES.length

/** 关卡类型：固定关卡沿用生成文件的口径，无尽关卡单独标记。 */
export type PeakStageKind = PeakStageDef['kind'] | 'endless'
export type PeakStage = Omit<PeakStageDef, 'kind'> & { kind: PeakStageKind }

const fixedCache = new Map<number, AITeam>()
const endlessCache = new Map<number, AITeam>()
const ENDLESS_TEAM_CACHE_LIMIT = 12

/** 关卡是否存在：1 关起无限延伸，但必须是安全整数。 */
export function peakStageExists(stage: unknown): boolean {
  return isPeakStageNumber(stage)
}

/** 读取关卡定义；101 关起按无尽规则生成。 */
export function peakStageDef(stage: number): PeakStage {
  const value = Math.round(stage)
  if (!peakStageExists(value)) throw new Error(`无效关卡：${stage}`)
  if (isEndlessPeakStage(value)) return endlessPeakStageDef(value)
  const index = value - 1
  const def = PEAK_STAGES[index]
  if (!def || def.stage !== value) throw new Error(`巅峰之路没有第 ${value} 关`)
  // actualCa 已在生成文件里算好：读关卡定义不需要加载冻结内容。
  return { ...def }
}

/** 读取关卡对手；固定关卡读冻结快照，无尽关卡按需生成。同一关只构建一次。 */
export function buildPeakTeam(stage: number): AITeam {
  const value = Math.round(stage)
  if (!peakStageExists(value)) throw new Error(`无效关卡：${stage}`)
  if (isEndlessPeakStage(value)) {
    const cached = endlessCache.get(value)
    if (cached) return structuredClone(cached)
    const team = buildEndlessPeakTeam(value)
    if (endlessCache.size >= ENDLESS_TEAM_CACHE_LIMIT) {
      const oldest = endlessCache.keys().next().value
      if (oldest !== undefined) endlessCache.delete(oldest)
    }
    endlessCache.set(value, team)
    return structuredClone(team)
  }
  const cached = fixedCache.get(value)
  if (cached) return structuredClone(cached)
  const team = frozenPveTeam('peak', String(value))
  fixedCache.set(value, team)
  return structuredClone(team)
}

/** 测试用：清空关卡球队缓存。 */
export function clearPeakTeamCache(): void {
  fixedCache.clear()
  endlessCache.clear()
}
