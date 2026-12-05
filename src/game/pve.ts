import type { AITeam, GameState, MatchContext, MatchRecord, PveLegendRecord, PveState } from './types.ts'
import { ensureCupSeason } from './cup.ts'
import { cupTeamAvailable, recordCupResult } from './cup-run.ts'
import { archivePastCups } from './pve-season.ts'
import { addLegendBook, awardLegendReward, ensureLegendBooks, hasLegendBook } from './legend-books.ts'
import { PEAK_SKILL_STAGES, peakSkillForStage } from './data/peak-skills.ts'
import { ensureCupCeilingClaims } from './cup-rewards.ts'
import { awardPeakMilestone, ensurePeakMilestones } from './peak-milestones.ts'
import { awardPeakShopPoints, ensureShop } from './shop.ts'
import { SS_LEGEND_TEAMS, SSS_LEGEND_TEAMS } from './data/legend-teams.ts'
import { LEGEND_KIT_REWARDS } from './data/kit-rewards.ts'
import { unlockClubTitle, unlockKitReward, unlockNameStyle, type ClubNameStyleId } from './club-cosmetics.ts'

const EMPTY_LEGEND: PveLegendRecord = { played: 0, won: 0, drawn: 0, lost: 0, goals: 0, conceded: 0 }

/**
 * 已通关关卡的上限：只用于拦住手改存档的荒谬值。
 * 无尽之路本身不封顶，但这个量级已经远超任何实际进度，且能让奖励账本扫描保持常数级。
 */
export const PEAK_CLEARED_MAX = 5_000

const LEGEND_MASTERY_REWARDS = [
  { teams: SS_LEGEND_TEAMS, title: 'legend_ss_clear', style: 'gold' },
  { teams: SSS_LEGEND_TEAMS, title: 'legend_sss_clear', style: 'rainbow' },
] satisfies { teams: readonly { id: string }[]; title: string; style: ClubNameStyleId }[]

export function syncLegendMasteryRewards(game: GameState): boolean {
  let changed = false
  for (const [id, kit] of LEGEND_KIT_REWARDS) {
    if ((game.pve?.legends?.[id]?.won ?? 0) > 0 && unlockKitReward(game, kit)) changed = true
  }
  for (const { teams, title, style } of LEGEND_MASTERY_REWARDS) {
    if (!teams.every(({ id }) => (game.pve?.legends?.[id]?.won ?? 0) > 0)) continue
    const titleAdded = unlockClubTitle(game, title)
    const styleAdded = unlockNameStyle(game, style)
    changed = titleAdded || styleAdded || changed
  }
  return changed
}

/** 旧存档补 PvE 字段；返回是否有改动。 */
export function ensurePve(game: GameState, worldTeams?: readonly AITeam[]): boolean {
  let changed = false
  if (!game.pve) {
    game.pve = {
      legends: {},
      peak: { cleared: 0, history: [] },
      cups: {},
      trophies: [],
    }
    changed = true
  }
  const pve = game.pve
  if (!pve.legends || typeof pve.legends !== 'object' || Array.isArray(pve.legends)) {
    pve.legends = {}
    changed = true
  }
  if (!pve.peak || typeof pve.peak !== 'object') {
    pve.peak = { cleared: 0, history: [] }
    changed = true
  }
  if (!Array.isArray(pve.peak.history)) {
    pve.peak.history = []
    changed = true
  }
  const reward = pve.peak.reward50
  if (reward && (!Number.isFinite(reward.claimedAt) || typeof reward.playerId !== 'string' || !reward.playerId || typeof reward.templateId !== 'string' || !reward.templateId || typeof reward.name !== 'string')) {
    delete pve.peak.reward50
    changed = true
  }
  if (!pve.cups || typeof pve.cups !== 'object' || Array.isArray(pve.cups)) {
    pve.cups = {}
    changed = true
  }
  if (!Array.isArray(pve.trophies)) {
    pve.trophies = []
    changed = true
  }
  // 升级前的杯赛没有对手快照，不能让新规则静默换掉旧对手；保留赛果并允许重报。
  const waitingForCupPool = pve.cupSeasonDeferred && pve.cupSeason?.seasonIndex !== game.season.index
  for (const run of Object.values(pve.cups)) {
    if (!run) continue
    if (!run.groups) { run.groups = []; changed = true }
    if (!run.participants) { run.participants = {}; changed = true }
    if (run.status === 'active' && !(waitingForCupPool && run.seasonPool) && Object.entries(run.participants).some(([id, entry]) => entry.kind !== 'player' && !cupTeamAvailable(game, run, id))) {
      run.status = 'void'
      changed = true
    }
  }
  // 通关进度：1 关起连续推进，100 关后进入无尽之路（不再封顶）。只排非法值与异常大的值。
  if (!Number.isSafeInteger(pve.peak.cleared) || pve.peak.cleared < 0) {
    pve.peak.cleared = 0
    changed = true
  } else if (pve.peak.cleared > PEAK_CLEARED_MAX) {
    pve.peak.cleared = PEAK_CLEARED_MAX
    changed = true
  }
  // 最高挑战：开赛即写入，必须是不小于已通关进度的安全整数。
  const challenged = pve.peak.challenged
  if (challenged !== undefined && (!Number.isSafeInteger(challenged) || challenged < 0)) {
    delete pve.peak.challenged
    changed = true
  } else if (typeof challenged === 'number' && challenged < pve.peak.cleared) {
    // 通关后最高挑战至少等于已通关（旧存档没有这个字段时按已通关补齐）。
    pve.peak.challenged = pve.peak.cleared
    changed = true
  } else if (challenged === undefined && pve.peak.cleared > 0) {
    pve.peak.challenged = pve.peak.cleared
    changed = true
  }
  const booksChanged = ensureLegendBooks(game)
  for (const [stage, id] of Object.entries(PEAK_SKILL_STAGES)) {
    if (pve.peak.cleared >= Number(stage) && !hasLegendBook(game, id, 'rainbow') && addLegendBook(game, id, 'rainbow')) changed = true
  }
  const cupsChanged = ensureCupCeilingClaims(game)
  const peakChanged = ensurePeakMilestones(game)
  const shopChanged = ensureShop(game)
  const archiveChanged = archivePastCups(game)
  const fieldChanged = ensureCupSeason(game, worldTeams)
  const masteryChanged = syncLegendMasteryRewards(game)
  return booksChanged || cupsChanged || peakChanged || shopChanged || archiveChanged || fieldChanged || masteryChanged || changed
}

export function legendRecordOf(game: GameState, legendId: string): PveLegendRecord {
  const row = game.pve?.legends?.[legendId]
  return row ? { ...row } : { ...EMPTY_LEGEND }
}

export function recordLegendResult(
  previous: PveLegendRecord | undefined,
  result: MatchRecord['result'],
  goals: number,
  conceded: number,
): PveLegendRecord {
  return {
    played: (previous?.played ?? 0) + 1,
    won: (previous?.won ?? 0) + Number(result === 'win'),
    drawn: (previous?.drawn ?? 0) + Number(result === 'draw'),
    lost: (previous?.lost ?? 0) + Number(result === 'loss'),
    goals: (previous?.goals ?? 0) + goals,
    conceded: (previous?.conceded ?? 0) + conceded,
  }
}

/** 一场 PvE 比赛结束后更新模式进度。联赛不调用。 */
export function applyPveResult(game: GameState, record: MatchRecord, context: MatchContext): void {
  if (context.isLeague) return
  ensurePve(game)
  const pve = game.pve as PveState
  const home = context.homeAway === 'home'
  const goals = home ? record.score.home : record.score.away
  const conceded = home ? record.score.away : record.score.home

  if (context.mode === 'legend') {
    // 引擎里的球队 id 是 legend-<defId>；存档按数据文件的 defId 记战绩。
    const key = context.opponentId.startsWith('legend-') ? context.opponentId.slice('legend-'.length) : context.opponentId
    const previous = pve.legends[key]
    const firstWin = (previous?.won ?? 0) === 0
    pve.legends[key] = recordLegendResult(previous, record.result, goals, conceded)
    awardLegendReward(game, key, record.result, firstWin)
    if (firstWin && record.result === 'win') syncLegendMasteryRewards(game)
    return
  }

  if (context.mode === 'cup') {
    recordCupResult(game, record, context)
    return
  }

  if (context.mode === 'peak' && context.stage) {
    pve.peak.history.unshift({
      stage: context.stage,
      at: Date.now(),
      matchId: record.id,
      won: record.result === 'win',
      score: { ...record.score },
    })
    if (pve.peak.history.length > 50) pve.peak.history.length = 50
    if (record.result === 'win') {
      pve.peak.cleared = Math.max(pve.peak.cleared, context.stage)
      const peakBook = peakSkillForStage(context.stage)
      if (peakBook) addLegendBook(game, peakBook.id, 'rainbow')
      awardPeakMilestone(game, context.stage)
      awardPeakShopPoints(game, context.stage)
    }
  }
}
