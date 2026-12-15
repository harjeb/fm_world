/**
 * 游戏内 48 小时全服问卷投票模型（服务端与前端共用）：
 * - 默认开启「赛程节奏意向投票」并锁定 48 小时收集窗口；
 * - 截止后保留结果展示 24 小时，仅作为下赛季规则参考。
 */
export type SchedulePollOptionId = 'keep' | 'daytime_8_22' | 'other'

export type PollOptionDef = {
  id: SchedulePollOptionId
  label: string
  description: string
  requiresComment?: boolean
}

export type PollDefinition = {
  id: string
  title: string
  description: string
  durationMs: number
  displayAfterCloseMs: number
  options: readonly PollOptionDef[]
}

export type PollVoteRecord = {
  optionId: SchedulePollOptionId
  comment?: string
  votedAt: number
  updatedAt: number
}

export type PollWindow = {
  startsAt: number
  closesAt: number
}

export type PollPublicSummary = {
  pollId: string
  title: string
  description: string
  options: readonly PollOptionDef[]
  startsAt: number
  closesAt: number
  displayUntil: number
  totalVotes: number
  counts: Record<SchedulePollOptionId, number>
  isOpen: boolean
  version: number
}

export type PollClientView = PollPublicSummary & {
  myVote: PollVoteRecord | null
  resultsVisible: boolean
}

export type PollBroadcastSummary = PollPublicSummary & {
  resultsVisible: boolean
}

export const POLL_DURATION_MS = 48 * 60 * 60 * 1000
export const POLL_DISPLAY_AFTER_CLOSE_MS = 24 * 60 * 60 * 1000
export const POLL_COMMENT_MIN_LENGTH_OTHER = 2
export const POLL_COMMENT_MAX_LENGTH = 300
export const ACTIVE_POLL_ID = 'schedule_night_rest_v1'

export const SCHEDULE_POLL_DEF: PollDefinition = {
  id: ACTIVE_POLL_ID,
  title: '赛程节奏意向投票（48 小时）',
  description: '近期不少教练反馈当前全天候赛程过于紧密，特收集各位对下赛季开赛时间安排的意向（48 小时内可随时修改选择）：',
  durationMs: POLL_DURATION_MS,
  displayAfterCloseMs: POLL_DISPLAY_AFTER_CLOSE_MS,
  options: [
    {
      id: 'keep',
      label: '保持现有赛程不变',
      description: '维持全天每 4 小时 1 轮共每天 6 轮（02:00 / 06:00 / 10:00 / 14:00 / 18:00 / 22:00），全赛季含杯赛与休整共 7 天。',
    },
    {
      id: 'daytime_8_22',
      label: '仅后半夜不安排球赛，仅在 08:00–22:00 开赛（赛季延长约 3 天）',
      description: '取消北京时间 00:00–07:59 全部凌晨联赛与杯赛（含 02:00 / 06:00 夜场）；08:00–22:00 维持每 4 小时 1 轮共每天 4 轮，38 轮常规赛约 9.5 天，完整赛季约 10 天（比目前延长约 3 天）。',
    },
    {
      id: 'other',
      label: '其他意见（自行填写）',
      description: '填写期望的开赛时段、每日轮数（如改为每天 3 轮约 13–14 天/赛季）或其他调整建议。',
      requiresComment: true,
    },
  ],
}

export function isSchedulePollOptionId(value: unknown): value is SchedulePollOptionId {
  return value === 'keep' || value === 'daytime_8_22' || value === 'other'
}

export function normalizePollComment(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return raw.replace(/\r\n?/g, '\n').replace(/\s+/g, ' ').trim()
}

export function validatePollVoteInput(
  optionId: unknown,
  rawComment: unknown,
  def: PollDefinition = SCHEDULE_POLL_DEF,
): { ok: true; optionId: SchedulePollOptionId; comment: string } | { ok: false; error: string } {
  if (!isSchedulePollOptionId(optionId)) {
    return { ok: false, error: '请选择有效的投票选项' }
  }
  const option = def.options.find((item) => item.id === optionId)
  if (!option) return { ok: false, error: '投票选项不存在' }
  const comment = normalizePollComment(rawComment)
  if (comment.length > POLL_COMMENT_MAX_LENGTH) {
    return { ok: false, error: `补充意见不能超过 ${POLL_COMMENT_MAX_LENGTH} 字` }
  }
  if (option.requiresComment && comment.length < POLL_COMMENT_MIN_LENGTH_OTHER) {
    return { ok: false, error: `选择「${option.label}」时请至少填写 ${POLL_COMMENT_MIN_LENGTH_OTHER} 个字的建议说明` }
  }
  return { ok: true, optionId, comment }
}

/** 根据实时票数汇总总览展示所需的公开统计；不含任何玩家个人评论或账号隐私。 */
export function buildPollSummary(
  def: PollDefinition,
  window: PollWindow,
  votes: Iterable<Pick<PollVoteRecord, 'optionId'>>,
  now: number,
  version: number,
): PollPublicSummary {
  const counts: Record<SchedulePollOptionId, number> = {
    keep: 0,
    daytime_8_22: 0,
    other: 0,
  }
  let totalVotes = 0
  for (const vote of votes) {
    if (!isSchedulePollOptionId(vote.optionId)) continue
    counts[vote.optionId]++
    totalVotes++
  }
  return {
    pollId: def.id,
    title: def.title,
    description: def.description,
    options: def.options,
    startsAt: window.startsAt,
    closesAt: window.closesAt,
    displayUntil: window.closesAt + def.displayAfterCloseMs,
    totalVotes,
    counts,
    isOpen: now < window.closesAt,
    version,
  }
}

/** 对未投票且仍在进行中的玩家隐藏各选项具体票数，避免跟风投票。 */
export function maskPollSummary(summary: PollPublicSummary, resultsVisible: boolean): PollBroadcastSummary {
  return {
    ...summary,
    resultsVisible,
    counts: resultsVisible
      ? { ...summary.counts }
      : { keep: 0, daytime_8_22: 0, other: 0 },
  }
}

export function buildPollClientView(summary: PollPublicSummary, myVote: PollVoteRecord | null): PollClientView {
  const resultsVisible = Boolean(myVote) || !summary.isOpen
  return {
    ...maskPollSummary(summary, resultsVisible),
    myVote: myVote ? { ...myVote } : null,
  }
}

/** 用于前端概览卡片显示剩余时间的长格式文案（避免超过 1 小时显示为几千分钟）。 */
export function formatPollCountdown(ms: number): string {
  const left = Math.max(0, ms)
  if (left <= 0) return '已截止'
  const totalMinutes = Math.ceil(left / 60_000)
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (hours >= 24) {
    const days = Math.floor(hours / 24)
    const remHours = hours % 24
    return remHours > 0 ? `${days} 天 ${remHours} 小时` : `${days} 天`
  }
  if (hours > 0) return minutes > 0 ? `${hours} 小时 ${minutes} 分` : `${hours} 小时`
  const secs = Math.ceil(left / 1000)
  if (left < 60_000) return `${secs} 秒`
  return `${minutes} 分`
}
