/**
 * 球探总监（chief_scout）小妖潜能情报系统（方案 A + 方案 C 辅助）
 *
 * - 方案 A（队内阶梯式潜能观察简报）：
 *   仅针对本队已签约的适龄年轻外场球员（≤24 岁、非球星/重生），且必须先在公开正式赛累计出场
 *   ≥ 270 分钟（约 3 场）后才出评估，彻底防止「秒签→秒验→秒裁」套利。
 *   按球探总监星级（1★–5★）逐档解锁线索，每次只聚焦 1 条当前最接近解锁的未觉醒天赋，
 *   绝不泄露总天赋条数与未觉醒的精确奖励数值。
 * - 方案 C 辅助（3★+ 自由市场总监私推）：
 *   仅对自己可见、按账号+世界种子确定性派生（刷新/重登绝不重抽）。
 *   对真实携带隐藏天赋的 16–19 岁自由新秀赋予更高命中权重，同时保留受控假阳性率，
 *   提升淘苗信噪比而不破坏「赌小妖」的悬念。
 */
import { caOf } from './ca.ts'
import { isClubStaffUnlocked, staffChiefScoutStars, type StaffStars } from './club-staff.ts'
import { careerStats } from './player-stats.ts'
import type { TalentAssignment } from './talent-rules.ts'
import type { TalentLedger } from './talents.ts'
import type { GameState, Player } from './types.ts'

export const CHIEF_SCOUT_MIN_OBSERVATION_MINUTES = 270
export const CHIEF_SCOUT_MAX_TRACKED_AGE = 24
export const CHIEF_SCOUT_MARKET_WATCH_MIN_STARS: StaffStars = 3

/** 方案 C：自由市场总监私推真阳性 / 假阳性概率（3★ / 4★ / 5★）。 */
export const DIRECTOR_MARKET_WATCH_RATES: Readonly<Record<3 | 4 | 5, { truePositive: number; falsePositive: number }>> = {
  3: { truePositive: 0.40, falsePositive: 0.10 },
  4: { truePositive: 0.55, falsePositive: 0.08 },
  5: { truePositive: 0.70, falsePositive: 0.06 },
}

export type ChiefScoutBriefingStatus = 'observing' | 'clear' | 'promising'
export type ChiefScoutMinutesBand = 'early' | 'building' | 'near' | 'ready'

export type ChiefScoutTalentBriefing = {
  stars: StaffStars
  status: ChiefScoutBriefingStatus
  headline: string
  summary: string
  observedMinutes: number
  requiredObservationMinutes: number
  /** 3★+：突破方向大类与执教建议（不含精确阈值）。 */
  directionLabel?: string
  directionHint?: string
  /** 4★+：年龄窗口与正式赛历练节奏档位。 */
  ageWindowStatus?: 'upcoming' | 'open'
  ageWindowText?: string
  minutesBand?: ChiefScoutMinutesBand
  minutesBandLabel?: string
  minutesBandText?: string
  /** 5★：当前最接近达标的单条突破课题详解（仍不暴露总条数与奖励数值）。 */
  specificTask?: string
  taskProgress?: string
  minutesProgress?: { current: number; required: number; met: boolean }
}

export type ChiefScoutIntel = {
  stars: StaffStars
  /** 本队符合审查条件的年轻球员潜能观察简报（按 playerId 索引）。 */
  briefings: Record<string, ChiefScoutTalentBriefing>
  /** 3★+ 球探总监在当前自由市场上私推的重点新秀 ID 列表（仅自己可见）。 */
  marketWatchIds: string[]
}

type PendingTalent = TalentAssignment['talents'][number]

type TemplateGuidance = {
  directionLabel: string
  directionHint: string
  taskText: (t: PendingTalent) => string
  progressText: (t: PendingTalent) => string
}

const TEMPLATE_GUIDANCE: Readonly<Record<string, TemplateGuidance>> = {
  natural_finisher: {
    directionLabel: '锋线终结',
    directionHint: '重点安排在门前终结与抢点位，需要一场高光破门演出捅破窗户纸。',
    taskText: (t) => `在单场正式赛中打入至少 ${t.threshold} 球`,
    progressText: () => '单场爆发条件（任一场正式赛达成即触发）',
  },
  box_hunter: {
    directionLabel: '连续破门',
    directionHint: '给予稳定首发与前场射门球权，连续多场正式赛破门有望触发蜕变。',
    taskText: (t) => `连续 ${t.threshold} 场正式赛取得进球`,
    progressText: (t) => `当前连场进球：${t.streak} / ${t.threshold} 场`,
  },
  super_sub: {
    directionLabel: '替补奇兵',
    directionHint: '后手替补登场冲击防线极具威胁，建议多安排其替补出战寻找破门良机。',
    taskText: (t) => `单赛季正式赛替补登场累计打入 ${t.threshold} 球`,
    progressText: (t) => `本季替补进球：${t.season.subGoals} / ${t.threshold} 球`,
  },
  target_forward: {
    directionLabel: '前场支点',
    directionHint: '在前场兼顾终结与做球策应，单季持续贡献进球与助攻即可突破。',
    taskText: (t) => `单赛季正式赛累计参与进球 + 助攻达 ${t.threshold} 次`,
    progressText: (t) => `本季进+助：${t.season.goals + t.season.assists} / ${t.threshold} 次`,
  },
  pass_master: {
    directionLabel: '连续送饼',
    directionHint: '赋予中前场组织与最后一传自由度，连续多场送出助攻是突破钥匙。',
    taskText: (t) => `连续 ${t.threshold} 场正式赛送出助攻`,
    progressText: (t) => `当前连场助攻：${t.streak} / ${t.threshold} 场`,
  },
  midfield_commander: {
    directionLabel: '单场组织大师',
    directionHint: '围绕其构建中前场出球轴心，需要一场多次助攻的统治级演出。',
    taskText: (t) => `在单场正式赛中送出至少 ${t.threshold} 次助攻`,
    progressText: () => '单场爆发条件（任一场正式赛达成即触发）',
  },
  creator: {
    directionLabel: '机会制造',
    directionHint: '放在前腰或进攻中场位持续输出威胁传球，单季累积创造大量机会。',
    taskText: (t) => `单赛季正式赛累计创造机会达 ${t.threshold} 次`,
    progressText: (t) => `本季创造机会：${t.season.chancesCreated} / ${t.threshold} 次`,
  },
  metronome: {
    directionLabel: '节拍掌控',
    directionHint: '安排在中场核心出球位，连续多场保持高传球量与高传球成功率。',
    taskText: (t) => `连续 ${t.threshold} 场正式赛保持高传球成功率与出球量`,
    progressText: (t) => `当前达标连场：${t.streak} / ${t.threshold} 场`,
  },
  iron_wall: {
    directionLabel: '防线零封',
    directionHint: '立足稳固防线体系，随队连续在正式赛中完成零封能加速防线蜕变。',
    taskText: (t) => `出场并随队连续 ${t.threshold} 场正式赛零封对手`,
    progressText: (t) => `当前连场零封：${t.streak} / ${t.threshold} 场`,
  },
  interceptor: {
    directionLabel: '硬核拦截',
    directionHint: '在对抗激烈的正式赛中承担扫荡与抢断任务，打出单场高频断球拦截。',
    taskText: (t) => `在单场正式赛中累计完成至少 ${t.threshold} 次抢断与拦截`,
    progressText: () => '单场爆发条件（任一场正式赛达成即触发）',
  },
  defensive_leader: {
    directionLabel: '防线领袖',
    directionHint: '坐稳后防主力位置，单季累计多场参与球队零封即可迎来上限跃升。',
    taskText: (t) => `单赛季正式赛累计参与 ${t.threshold} 场球队零封`,
    progressText: (t) => `本季参与零封：${t.season.cleanSheets} / ${t.threshold} 场`,
  },
  wing_engine: {
    directionLabel: '边路插上助攻',
    directionHint: '多安排在边后卫 / 翼卫位积极前插传中，单季累积助攻是突破关键。',
    taskText: (t) => `单赛季正式赛累计送出 ${t.threshold} 次助攻`,
    progressText: (t) => `本季助攻：${t.season.assists} / ${t.threshold} 次`,
  },
  calm_response: {
    directionLabel: '稳健发挥',
    directionHint: '在熟悉位置保持连续多场高评分输出，沉淀大赛稳定气质。',
    taskText: (t) => `连续 ${t.threshold} 场正式赛保持高赛后评分`,
    progressText: (t) => `当前高分连场：${t.streak} / ${t.threshold} 场`,
  },
  team_pillar: {
    directionLabel: '铁人支柱',
    directionHint: '保证主力出场时间，单季多场踢满 90 分钟并交出稳健评分。',
    taskText: (t) => `单赛季正式赛累计 ${t.threshold} 场踢满全场且评分优异`,
    progressText: (t) => `本季达标满场：${t.season.full90GoodRatings} / ${t.threshold} 场`,
  },
}

function hashUnit(key: string): number {
  let h = 2166136261 >>> 0
  for (let i = 0; i < key.length; i += 1) {
    h ^= key.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  // Extra avalanche mixing so similar playerIds have independent hashes.
  h ^= h >>> 16
  h = Math.imul(h, 0x7feb352d) >>> 0
  h ^= h >>> 15
  h = Math.imul(h, 0x846ca68b) >>> 0
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

function isBriefingSubject(player: Player): boolean {
  const age = player.age ?? 99
  if (!Number.isFinite(age) || age > CHIEF_SCOUT_MAX_TRACKED_AGE) return false
  if (player.starKey || player.generation) return false
  if ((player.basePositions?.GK ?? player.positions?.GK ?? 0) > 0) return false
  if (player.talentGrants?.length) return true
  const baseCa = caOf(player.baseAttrs ?? player.attrs, false)
  return baseCa <= 220
}

function isMarketWatchCandidate(player: Player): boolean {
  const age = player.age ?? 0
  if (!Number.isInteger(age) || age < 16 || age > 19) return false
  if (player.starKey || player.generation || player.talentGrants?.length) return false
  if ((player.basePositions?.GK ?? player.positions?.GK ?? 0) > 0) return false
  return caOf(player.baseAttrs ?? player.attrs, false) <= 220
}

function observedMinutesOf(
  game: GameState,
  playerId: string,
  extraAppearances?: Readonly<Record<string, readonly number[]>>,
): number {
  const fromHistory = careerStats(game, playerId).minutes
  const list = extraAppearances?.[playerId]
  const fromBook = Array.isArray(list) ? list.reduce((sum, m) => sum + (Number.isFinite(m) && m > 0 ? m : 0), 0) : 0
  return Math.max(fromHistory, fromBook)
}

function pickFocusTalent(assignment: TalentAssignment, age: number): PendingTalent | undefined {
  const pending = assignment.talents.filter((t) => t.status === 'pending' && age <= t.latestAge)
  if (!pending.length) return undefined
  const cumMs = assignment.cumulativeMs
  return [...pending].sort((a, b) => {
    const aOpen = age >= a.startAge ? 0 : 1
    const bOpen = age >= b.startAge ? 0 : 1
    if (aOpen !== bOpen) return aOpen - bOpen
    const aRatio = Math.min(1, cumMs / Math.max(1, a.requiredMs))
    const bRatio = Math.min(1, cumMs / Math.max(1, b.requiredMs))
    if (Math.abs(bRatio - aRatio) > 1e-6) return bRatio - aRatio
    return a.tier - b.tier || a.requiredMinutes - b.requiredMinutes
  })[0]
}

function describeMinutesBand(cumMs: number, requiredMs: number): { band: ChiefScoutMinutesBand; label: string; text: string } {
  const ratio = cumMs / Math.max(1, requiredMs)
  if (ratio >= 1) {
    return {
      band: 'ready',
      label: '历练已足',
      text: '正式赛累计历练已达标，在窗口期内打出对应代表作即可突破。',
    }
  }
  if (ratio >= 0.7) {
    return {
      band: 'near',
      label: '临近达标',
      text: '正式赛历练已接近门槛（约七成以上），再多踢数场即可具备兑现资格。',
    }
  }
  if (ratio >= 0.35) {
    return {
      band: 'building',
      label: '稳步积累',
      text: '正在稳步积累正式赛经验，建议继续保持稳定出场时间。',
    }
  }
  return {
    band: 'early',
    label: '历练尚浅',
    text: '正式赛累计历练仍明显不足，建议多安排联赛/杯赛出场或外租锻炼。',
  }
}

export function evaluateChiefScoutBriefing(
  stars: StaffStars,
  player: Player,
  observedMinutes: number,
  assignment: TalentAssignment | undefined,
): ChiefScoutTalentBriefing | null {
  if (!isBriefingSubject(player)) return null
  const roundedObs = Math.max(0, Math.round(observedMinutes))
  if (roundedObs < CHIEF_SCOUT_MIN_OBSERVATION_MINUTES) {
    return {
      stars,
      status: 'observing',
      headline: '样本不足 · 持续观察中',
      summary: `球探总监需要更多正式赛样本（当前约 ${roundedObs} / ${CHIEF_SCOUT_MIN_OBSERVATION_MINUTES} 分钟），再踢几场正式联赛或杯赛即可给出潜能评估。`,
      observedMinutes: roundedObs,
      requiredObservationMinutes: CHIEF_SCOUT_MIN_OBSERVATION_MINUTES,
    }
  }

  const age = player.age ?? 19
  const focus = assignment ? pickFocusTalent(assignment, age) : undefined
  if (!focus || !assignment) {
    const hasGrants = Boolean(player.talentGrants?.length)
    return {
      stars,
      status: 'clear',
      headline: '成长空间已基本清晰',
      summary: hasGrants
        ? '已兑现过潜能突破；总监结合近期正式赛表现判断，目前暂未观察到新的隐性突破窗口。'
        : '总监结合正式赛表现评估，这名球员的技术轮廓与成长上限已基本定型，暂未发现明显的隐性突破迹象。',
      observedMinutes: roundedObs,
      requiredObservationMinutes: CHIEF_SCOUT_MIN_OBSERVATION_MINUTES,
    }
  }

  const briefing: ChiefScoutTalentBriefing = {
    stars,
    status: 'promising',
    headline: '存在未兑现的突破迹象',
    summary: '总监认为这名年轻球员在正式赛中展现出超出当前上限的潜质，建议持续给予正式比赛出场时间。',
    observedMinutes: roundedObs,
    requiredObservationMinutes: CHIEF_SCOUT_MIN_OBSERVATION_MINUTES,
  }

  const guidance = TEMPLATE_GUIDANCE[focus.template]
  if (stars >= 3 && guidance) {
    briefing.directionLabel = guidance.directionLabel
    briefing.directionHint = guidance.directionHint
  }

  if (stars >= 4) {
    const open = age >= focus.startAge
    briefing.ageWindowStatus = open ? 'open' : 'upcoming'
    briefing.ageWindowText = open
      ? `正处于最佳爆发窗口（当前 ${age} 岁，最晚至 ${focus.latestAge} 岁）`
      : `预计 ${focus.startAge} 岁起进入爆发窗口（当前 ${age} 岁），现在可先攒正式赛历练`
    const minBand = describeMinutesBand(assignment.cumulativeMs, focus.requiredMs)
    briefing.minutesBand = minBand.band
    briefing.minutesBandLabel = minBand.label
    briefing.minutesBandText = minBand.text
  }

  if (stars >= 5 && guidance) {
    const curMin = Math.max(0, Math.floor(assignment.cumulativeMs / 60_000))
    briefing.specificTask = guidance.taskText(focus)
    briefing.taskProgress = guidance.progressText(focus)
    briefing.minutesProgress = {
      current: curMin,
      required: focus.requiredMinutes,
      met: assignment.cumulativeMs >= focus.requiredMs,
    }
  }

  return briefing
}

/**
 * 方案 C 辅助：判定自由市场候选新秀是否命中本账号球探总监私推。
 * 3★+ 生效，确定性哈希保证刷新页面不重抽；高星提高真阳性并压低假阳性，但保留盲盒悬念。
 */
export function isDirectorMarketRecommended(
  stars: number,
  player: Player,
  ledger: TalentLedger | undefined,
  viewerSalt: string,
): boolean {
  if (stars < CHIEF_SCOUT_MARKET_WATCH_MIN_STARS) return false
  if (!isMarketWatchCandidate(player)) return false
  const clamped = (stars >= 5 ? 5 : stars === 4 ? 4 : 3) as 3 | 4 | 5
  const rates = DIRECTOR_MARKET_WATCH_RATES[clamped]
  const entry = ledger?.entries[player.id]
  const hasPendingTalent = Boolean(entry?.assignment?.talents.some((t) => t.status === 'pending'))
  const roll = hashUnit(`${viewerSalt}:director-watch:${player.id}`)
  return roll < (hasPendingTalent ? rates.truePositive : rates.falsePositive)
}

export type BuildChiefScoutIntelOptions = {
  ledger?: TalentLedger
  marketPool?: readonly Player[]
  appearances?: Readonly<Record<string, readonly number[]>>
  viewerSalt?: string
}

/**
 * 为指定俱乐部构建球探总监情报投影（联机由服务端基于共享账本计算，单机由本地账本实时计算）。
 */
export function buildChiefScoutIntel(
  game: GameState,
  options: BuildChiefScoutIntelOptions = {},
): ChiefScoutIntel | undefined {
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  if (!isClubStaffUnlocked(seasonIndex)) return undefined
  const rawStars = staffChiefScoutStars(game)
  if (rawStars <= 0) return undefined
  const stars = rawStars as StaffStars
  const ledger = options.ledger ?? (game.shared ? undefined : game.localTalents)
  const briefings: Record<string, ChiefScoutTalentBriefing> = {}
  for (const player of game.roster) {
    if (!isBriefingSubject(player)) continue
    const obsMin = observedMinutesOf(game, player.id, options.appearances)
    const assignment = ledger?.entries[player.id]?.assignment
    const briefing = evaluateChiefScoutBriefing(stars, player, obsMin, assignment)
    if (briefing) briefings[player.id] = briefing
  }

  const marketWatchIds: string[] = []
  if (stars >= CHIEF_SCOUT_MARKET_WATCH_MIN_STARS) {
    const pool = options.marketPool ?? (game.shared ? [] : game.freeStars)
    const salt = options.viewerSalt ?? `local:${game.seed}`
    for (const player of pool) {
      if (isDirectorMarketRecommended(stars, player, ledger, salt)) {
        marketWatchIds.push(player.id)
      }
    }
  }

  return { stars, briefings, marketWatchIds }
}

/** 客户端/单机统一读取入口：联机读服务端投影，单机实时按本地账本计算。 */
export function resolveChiefScoutIntel(game: GameState): ChiefScoutIntel | undefined {
  if (game.shared) return game.chiefScoutIntel
  return buildChiefScoutIntel(game)
}
