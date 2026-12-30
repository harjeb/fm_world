import { ALL_ATTRIBUTES, POSITIONS, type AttrKey, type DetailedPosition, type DetailedPositionTable, type Player, type Position, type PositionTable } from '../game/types.ts'
import type { TalentGrant } from '../game/talent-types.ts'
import type { ChiefScoutTalentBriefing } from '../game/chief-scout-intel.ts'
import { mainDetailedPosition } from '../game/detailed-positions.ts'
import { attrLabel, esc } from './format.ts'

type TalentWatchSubject = {
  age?: number
  talentWatch?: boolean
  positions?: PositionTable
  detailedPositions?: DetailedPositionTable
  positionProfile?: { primary?: DetailedPosition }
  primaryDetailedPosition?: DetailedPosition
}

type PositionCommentMap = Record<DetailedPosition, string>

const POSITION_COMMENTS: PositionCommentMap = {
  GK: '建议观察他在禁区内的站位与出击',
  LB: '可以多看看他在边路的上下往返',
  CB: '建议观察他的防守选位与对抗',
  RB: '可以多看看他在边路的上下往返',
  DMF: '建议观察他在中场的身后保护与出球',
  LMF: '可以多看看他在边路的处理球',
  CMF: '可以多看看他在中场的接应与转移',
  RMF: '可以多看看他在边路的处理球',
  AMF: '建议观察他在肋部的拿球与最后一传',
  LWF: '可以多看看他在边路的处理球',
  SS: '建议观察他在禁区前沿的跑位与配合',
  CF: '建议观察他在禁区内的跑位',
  RWF: '可以多看看他在边路的处理球',
}

const COARSE_POSITION_COMMENTS: Record<Position, string> = {
  GK: POSITION_COMMENTS.GK,
  CB: POSITION_COMMENTS.CB,
  W: POSITION_COMMENTS.LWF,
  CM: POSITION_COMMENTS.CMF,
  ST: POSITION_COMMENTS.CF,
}

const ATTR_KEYS = new Set<string>(ALL_ATTRIBUTES)

function coarsePosition(positions: PositionTable): Position {
  return [...POSITIONS].sort((a, b) => positions[b] - positions[a])[0] ?? 'CM'
}

function watchPosition(subject: TalentWatchSubject): { detailed?: DetailedPosition; coarse?: Position } {
  if (subject.positions) {
    const detailed = mainDetailedPosition({
      positions: subject.positions,
      ...(subject.detailedPositions ? { detailedPositions: subject.detailedPositions } : {}),
      ...(subject.positionProfile ? { positionProfile: subject.positionProfile as Player['positionProfile'] } : {}),
      ...(subject.primaryDetailedPosition ? { primaryDetailedPosition: subject.primaryDetailedPosition } : {}),
    })
    return { detailed, coarse: coarsePosition(subject.positions) }
  }
  return { detailed: subject.primaryDetailedPosition }
}

export function talentWatchComment(subject: TalentWatchSubject | undefined | null): string | undefined {
  if (!subject || subject.talentWatch !== true || (subject.age ?? 19) > 19) return undefined
  const position = watchPosition(subject)
  const detail = (position.detailed && POSITION_COMMENTS[position.detailed])
    ?? (position.coarse && COARSE_POSITION_COMMENTS[position.coarse])
    ?? '可以多看看他的日常训练与成长'
  return `值得跟踪 · ${detail}`
}

export function renderTalentWatchLine(subject: TalentWatchSubject | undefined | null, options: { compact?: boolean } = {}): string {
  const comment = talentWatchComment(subject)
  if (!comment) return ''
  if (options.compact) return '<span class="talent-watch talent-watch-compact talent-watch-badge">★ 值得跟踪</span>'
  return `<div class="talent-watch talent-watch-full" role="note"><span class="talent-watch-star" aria-hidden="true">★</span><span>${esc(comment)}</span></div>`
}

export function renderDirectorMarketWatchLine(recommended: boolean, stars: number): string {
  if (!recommended || stars < 3) return ''
  return `<div class="director-watch-full" role="note"><span class="director-watch-gem" aria-hidden="true">◆</span><span><b>球探总监私推（${stars}★）</b>· 总监结合球探网建议重点留意这名适龄新秀的成长潜质（仅本俱乐部可见，非必中保证）</span></div>`
}

export function renderChiefScoutBriefing(briefing: ChiefScoutTalentBriefing | undefined | null): string {
  if (!briefing) return ''
  const starText = '★'.repeat(briefing.stars)
  const statusPill = briefing.status === 'promising'
    ? '<span class="csb-pill is-promising">潜能追踪</span>'
    : briefing.status === 'observing'
      ? '<span class="csb-pill is-observing">样本观察中</span>'
      : '<span class="csb-pill is-clear">空间明晰</span>'
  const details: string[] = []
  if (briefing.status === 'observing') {
    const pct = Math.max(0, Math.min(100, Math.round((briefing.observedMinutes / Math.max(1, briefing.requiredObservationMinutes)) * 100)))
    details.push(`<div class="csb-row"><span class="csb-k">正式赛观察样本</span><span class="csb-v"><b>${briefing.observedMinutes} / ${briefing.requiredObservationMinutes}</b> 分钟（${pct}%）</span></div>`)
  } else if (briefing.status === 'promising') {
    if (briefing.directionLabel) {
      details.push(`<div class="csb-row"><span class="csb-k">突破方向（3★）</span><span class="csb-v"><b class="csb-dir">${esc(briefing.directionLabel)}</b> · ${esc(briefing.directionHint ?? '')}</span></div>`)
    }
    if (briefing.ageWindowText) {
      details.push(`<div class="csb-row"><span class="csb-k">年龄窗口（4★）</span><span class="csb-v">${esc(briefing.ageWindowText)}</span></div>`)
    }
    if (briefing.minutesBandText) {
      details.push(`<div class="csb-row"><span class="csb-k">历练节奏（4★）</span><span class="csb-v"><b class="csb-band is-${briefing.minutesBand ?? 'early'}">${esc(briefing.minutesBandLabel ?? '')}</b> · ${esc(briefing.minutesBandText)}</span></div>`)
    }
    if (briefing.specificTask) {
      const minText = briefing.minutesProgress
        ? `（累计正式赛 ${briefing.minutesProgress.current} / ${briefing.minutesProgress.required} 分钟${briefing.minutesProgress.met ? ' · 已达标' : ''}）`
        : ''
      details.push(`<div class="csb-row is-task"><span class="csb-k">突破课题（5★）</span><span class="csb-v"><b>${esc(briefing.specificTask)}</b>${briefing.taskProgress ? ` · ${esc(briefing.taskProgress)}` : ''}${esc(minText)}</span></div>`)
    }
  }
  return `<section class="profile-history chief-scout-briefing is-${briefing.status}" data-chief-scout-briefing>
    <div class="csb-head">
      <h3>球探总监潜能评估 <span class="csb-stars" aria-label="${briefing.stars} 星">${starText}</span></h3>
      ${statusPill}
    </div>
    <p class="csb-headline"><b>${esc(briefing.headline)}</b> — ${esc(briefing.summary)}</p>
    ${details.length ? `<div class="csb-rows">${details.join('')}</div>` : ''}
  </section>`
}

function validGrants(grants: readonly TalentGrant[] | undefined): TalentGrant[] {
  if (!Array.isArray(grants)) return []
  return grants.filter((grant): grant is TalentGrant =>
    !!grant && typeof grant.id === 'string' && typeof grant.name === 'string'
    && Number.isFinite(grant.seasonIndex) && Number.isFinite(grant.at),
  )
}

function deltaNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value !== 0 ? value : undefined
}

function deltaText(value: number): string {
  const abs = Math.abs(value)
  const text = Number.isInteger(value) || Math.abs(abs - Math.round(abs)) < 1e-6
    ? String(Math.round(abs))
    : abs.toFixed(1)
  return `${value > 0 ? '+' : '-'}${text}`
}

function deltaEntries(delta: Partial<Record<AttrKey, number>> | undefined): [AttrKey, number][] {
  if (!delta) return []
  return Object.entries(delta)
    .filter(([key, value]) => ATTR_KEYS.has(key) && deltaNumber(value) !== undefined)
    .map(([key, value]) => [key as AttrKey, value as number])
}

export type TalentGrantHistoryOptions = {
  canSeeExactHiddenDelta?: boolean
}

export function renderTalentGrantHistory(
  player: Pick<Player, 'talentGrants'> | undefined | null,
  options: TalentGrantHistoryOptions = {},
): string {
  const grants = validGrants(player?.talentGrants)
  if (grants.length === 0) return ''
  const exactHidden = options.canSeeExactHiddenDelta === true
  const rows = [...grants].sort((a, b) => b.at - a.at || b.seasonIndex - a.seasonIndex).map((grant) => {
    const mainDeltas = deltaEntries(grant.main).map(([key, value]) =>
      `<span class="talent-grant-delta"><span class="talent-grant-attr">${esc(attrLabel(key))}</span> 个人上限 <b>${deltaText(value)}</b></span>`,
    ).join('')
    const hidden = deltaEntries(grant.hidden)
    const hiddenDeltas = grant.hiddenImproved || (!exactHidden && hidden.length > 0)
      ? '<span class="talent-grant-delta talent-grant-delta-hidden">隐藏属性个人上限提升</span>'
      : hidden.map(([key, value]) =>
          `<span class="talent-grant-delta talent-grant-delta-hidden"><span class="talent-grant-attr">${esc(attrLabel(key))}</span> 个人上限 <b>${deltaText(value)}</b></span>`,
        ).join('')
    const when = Number.isFinite(grant.at) ? new Date(grant.at).toLocaleString() : ''
    return `<div class="log-row talent-grant-row" data-talent-grant="${esc(grant.id)}">
      <div class="log-head"><b>${esc(grant.name)}</b><span class="muted small">第 ${grant.seasonIndex} 赛季 · 比赛 ${esc(grant.matchId)}${when ? ` · ${esc(when)}` : ''}</span></div>
      <div class="talent-grant-deltas">${mainDeltas}${hiddenDeltas || ''}</div>
    </div>`
  }).join('')
  return `<section class="profile-history talent-history" data-talent-history>
    <h3>觉醒记录 <small class="muted">已确认 ${grants.length} 次</small></h3>
    <div class="log compact">${rows}</div>
  </section>`
}

export function latestTalentHiddenDeltas(player: Pick<Player, 'talentGrants'> | undefined | null): { key: AttrKey; delta: number }[] {
  const seen = new Set<AttrKey>()
  const out: { key: AttrKey; delta: number }[] = []
  const grants = validGrants(player?.talentGrants).sort((a, b) => b.at - a.at || b.seasonIndex - a.seasonIndex)
  for (const grant of grants) {
    for (const [key, value] of deltaEntries(grant.hidden)) {
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ key, delta: value })
    }
  }
  return out
}

export function latestTalentHiddenDelta(player: Pick<Player, 'talentGrants'> | undefined | null, key: AttrKey): number | undefined {
  return latestTalentHiddenDeltas(player).find((entry) => entry.key === key)?.delta
}

export function hasTalentGrantAfter(player: Pick<Player, 'talentGrants'> | undefined | null, at: number): boolean {
  if (!Number.isFinite(at)) return false
  return validGrants(player?.talentGrants).some((grant) => grant.at > at)
}

type TrainingSnapshotLike = {
  candidate?: Pick<Player, 'talentGrants'>
  startedAt?: number
}

export function renderTalentTrainingSnapshotNotice(
  player: Pick<Player, 'talentGrants'> | undefined | null,
  session: TrainingSnapshotLike | undefined | null,
): string {
  if (!session) return ''
  const current = validGrants(player?.talentGrants)
  if (current.length === 0) return ''
  const snapshotIds = new Set(validGrants(session.candidate?.talentGrants).map((grant) => grant.id))
  if (!current.some((grant) => !snapshotIds.has(grant.id))) return ''
  return `<div class="banner warn compact talent-training-notice" role="status"><b>觉醒发生在培养期间</b><span>本期课程按原上限结算，新课程可使用新增空间。</span></div>`
}
