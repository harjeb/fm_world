import {
  activeSatisfactionConcern,
  addRelationshipContribution,
  openSatisfactionConcern,
  replaceSatisfactionRole,
  resolveSatisfactionConcern,
  type SatisfactionRole,
  type SatisfactionState,
} from './satisfaction.ts'
import {
  createPlayingTimePromise,
  createRenewalPromise,
  type PlayingRole,
} from './satisfaction-promises.ts'
import { createReleasePromise, type ReleaseTerms } from './satisfaction-release.ts'

export type SatisfactionDialogueChoice =
  | 'explain'
  | 'promise-playing-time'
  | 'promise-release'
  | 'renew'
  | 'lower-role'
  | 'hard-reject'

export type SatisfactionDialogueContext = {
  concernId: string
  windowId?: string
  releaseTerms?: ReleaseTerms
  renewal?: { minWage: number; minYears: number }
  newRole?: SatisfactionRole
}

export type SatisfactionDialogueOption = {
  choice: SatisfactionDialogueChoice
  label: string
  description: string
  enabled: boolean
  disabledReason?: string
}

const roleRank: Record<Exclude<SatisfactionRole, null>, number> = { prospect: 0, rotation: 1, 'first-team': 2, star: 3 }
const roleShare: Record<Exclude<SatisfactionRole, null | 'prospect'>, number> = { star: 0.7, 'first-team': 0.55, rotation: 0.25 }
const COOLDOWN_MATCHES = 3

export function satisfactionDialogueOptions(state: SatisfactionState, context: SatisfactionDialogueContext): SatisfactionDialogueOption[] {
  const concern = state.concerns.find(item => item.id === context.concernId)
  const unavailable = (reason: string): SatisfactionDialogueOption[] => [
    { choice: 'explain', label: '解释并安抚', description: '说明原因，获得 2 场观察缓冲。', enabled: false, disabledReason: reason },
  ]
  if (!concern) return unavailable('这条诉求已经结束')
  if (concern.status === 'resolved') return unavailable('这条诉求已经解决')
  if (state.clock.matchSequence < concern.nextDiscussibleMatchSequence) {
    return unavailable(`还需 ${concern.nextDiscussibleMatchSequence - state.clock.matchSequence} 场正式比赛才能再次沟通`)
  }
  const activeTimePromise = concern.activePromiseId
    ? state.promises.playingTime.find(promise => promise.id === concern.activePromiseId && promise.status === 'active')
    : state.promises.playingTime.find(promise => promise.concernId === concern.id && promise.status === 'active')
  const activeRelease = state.promises.releases.find(promise => promise.membershipId === state.membershipId && promise.status === 'active')
  const activeRenewal = state.promises.renewals.find(promise => (promise.id === concern.activePromiseId || promise.concernId === concern.id) && promise.status === 'active')
  const explained = concern.kind === 'broken-promise'
    || (concern.lastExplanationMatchSequence !== undefined && state.clock.matchSequence - concern.lastExplanationMatchSequence < 2)
  const explainDisabledReason = concern.kind === 'broken-promise'
    ? '明确违约后无法再靠口头解释安抚'
    : '刚刚解释过，需要至少 2 场正式比赛后才能再次安抚'
  const role = state.role
  const canPromiseTime = !!role && role !== 'prospect' && !activeTimePromise
  const lowerRole = context.newRole ?? null
  const currentShare = state.appearances.length
    ? state.appearances.reduce((sum, item) => sum + item.minuteShare, 0) / state.appearances.length
    : null
  const lowerSupported = lowerRole && lowerRole !== 'prospect' && lowerRole !== null
    ? currentShare === null || currentShare >= roleShare[lowerRole] - 0.05
    : false
  const canLower = !!role && !!lowerRole && lowerRole !== 'prospect' && roleRank[lowerRole] < roleRank[role] && lowerSupported
    && !state.promises.playingTime.some(promise => promise.status === 'active' || promise.status === 'breached')
    && !state.promises.seasonGoals.some(promise => promise.status === 'breached')
    && state.transferRequest?.status !== 'active'
  return [
    {
      choice: 'explain',
      label: '解释并安抚',
      description: '只提供 2 场观察缓冲，不直接清除根因。',
      enabled: !explained,
      ...(explained ? { disabledReason: explainDisabledReason } : {}),
    },
    {
      choice: 'promise-playing-time',
      label: '承诺未来 5 场改善出场',
      description: '从下一场正式比赛开始统计，达标恢复信任，未达标视为违约。',
      enabled: canPromiseTime,
      ...(canPromiseTime ? {} : { disabledReason: role === 'prospect' || role === null ? '没有可验收的出场定位' : '已有同诉求的活跃出场承诺' }),
    },
    {
      choice: 'promise-release',
      label: '同意达到条件即放行',
      description: '记录最低转会费、首付和买方范围；合格报价出现时不能反悔。',
      enabled: concern.kind === 'blocked-transfer' && !activeRelease && !!context.releaseTerms,
      ...(concern.kind !== 'blocked-transfer' ? { disabledReason: '只有真实报价被拒后才可以谈放行' }
        : activeRelease ? { disabledReason: '已有活跃的放行承诺' }
          : !context.releaseTerms ? { disabledReason: '缺少可验收的报价条件' } : {}),
    },
    {
      choice: 'renew',
      label: '提议加薪续约',
      description: '必须实际完成合同签字才算兑现，点击入口本身不加分。',
      enabled: !!context.renewal && !activeRenewal,
      ...(activeRenewal ? { disabledReason: '已有活跃的续约承诺' }
        : !context.renewal ? { disabledReason: '当前没有可用的续约条件' } : {}),
    },
    {
      choice: 'lower-role',
      label: '协商降低定位',
      description: '仅在无活跃违约且实际出场支持新定位时提供，需要球员接受。',
      enabled: canLower,
      ...(canLower ? {} : { disabledReason: '当前出场表现或承诺记录不支持降低定位' }),
    },
    {
      choice: 'hard-reject',
      label: '强硬拒绝并维持现状',
      description: '关系明显下降并可能提出转会请求，但不会随机强制卖人。',
      enabled: true,
    },
  ]
}

export type SatisfactionDialogueResult = {
  state: SatisfactionState
  changed: boolean
  error?: string
  message: string
  navigatesToContracts?: boolean
  roleChangedTo?: SatisfactionRole
}

/** Deterministic dialogue transitions; no hidden success roll. */
export function applySatisfactionDialogue(
  previous: SatisfactionState,
  choice: SatisfactionDialogueChoice,
  context: SatisfactionDialogueContext,
): SatisfactionDialogueResult {
  const targetConcern = previous.concerns.find(item => item.id === context.concernId)
  if (!targetConcern || targetConcern.status === 'resolved') {
    return { state: previous, changed: false, error: 'CONCERN_CLOSED', message: '这条诉求已经解决或结束' }
  }
  if (previous.clock.matchSequence < targetConcern.nextDiscussibleMatchSequence) {
    return {
      state: previous,
      changed: false,
      error: 'COOLDOWN_ACTIVE',
      message: `还需 ${targetConcern.nextDiscussibleMatchSequence - previous.clock.matchSequence} 场正式比赛才能再次沟通`,
    }
  }
  const activeTime = targetConcern.activePromiseId
    ? previous.promises.playingTime.find(p => p.id === targetConcern.activePromiseId && p.status === 'active')
    : previous.promises.playingTime.find(p => p.concernId === targetConcern.id && p.status === 'active')
  const activeRelease = previous.promises.releases.find(p => p.membershipId === previous.membershipId && p.status === 'active')
  const activeRenewal = previous.promises.renewals.find(p => (p.id === targetConcern.activePromiseId || p.concernId === targetConcern.id) && p.status === 'active')
  if ((choice === 'promise-playing-time' && activeTime)
    || (choice === 'promise-release' && activeRelease)
    || (choice === 'renew' && activeRenewal)) {
    const conflictOpt = satisfactionDialogueOptions(previous, context).find(item => item.choice === choice)
    return { state: previous, changed: false, error: 'PROMISE_CONFLICT', message: conflictOpt?.disabledReason ?? '已有同类活跃承诺' }
  }
  if ((choice === 'promise-release' && targetConcern.kind === 'blocked-transfer' && !context.releaseTerms)
    || (choice === 'renew' && !context.renewal)
    || (choice === 'lower-role' && !context.newRole)) {
    return { state: previous, changed: false, error: 'INVALID_TERMS', message: '缺少或无效的沟通条款' }
  }
  const options = satisfactionDialogueOptions(previous, context)
  const option = options.find(item => item.choice === choice)
  if (!option) return { state: previous, changed: false, error: 'CHOICE_UNAVAILABLE', message: '无效的沟通选项' }
  if (!option.enabled) return { state: previous, changed: false, error: 'CHOICE_UNAVAILABLE', message: option.disabledReason ?? '当前无法选择该选项' }
  const state = structuredClone(previous)
  const concern = state.concerns.find(item => item.id === context.concernId)!
  const sequence = state.clock.matchSequence
  concern.nextDiscussibleMatchSequence = sequence + COOLDOWN_MATCHES
  state.revision++

  switch (choice) {
    case 'explain': {
      concern.status = 'discussing'
      concern.lastExplanationMatchSequence = sequence
      concern.explainedUntilMatchSequence = sequence + 2
      return { state, changed: true, message: '已解释球队计划：接下来 2 场正式比赛先观察，根因不会因此消失。' }
    }
    case 'promise-playing-time': {
      const role = state.role as PlayingRole
      const id = `playing-time:${state.membershipId}:${sequence}:${concern.id}`
      const promise = createPlayingTimePromise(id, state.membershipId, role, sequence, { concernId: concern.id, targetMatches: 5 })
      state.promises.playingTime.push(promise)
      concern.status = 'monitoring'
      concern.activePromiseId = promise.id
      return { state, changed: true, message: `已承诺未来 5 场正式比赛出场份额达到 ${Math.round(promise.targetShare * 100)}%。` }
    }
    case 'promise-release': {
      if (!context.releaseTerms) return { state: previous, changed: false, error: 'INVALID_TERMS', message: '缺少放行条件' }
      const id = `release:${state.membershipId}:${sequence}:${concern.id}`
      const promise = createReleasePromise(id, state.membershipId, context.windowId ?? `window:${state.clock.season}`, context.releaseTerms, concern.id)
      concern.status = 'monitoring'
      concern.activePromiseId = promise.id
      state.promises.releases.push(promise)
      return { state, changed: true, message: `已承诺：合格报价达到 ${context.releaseTerms.minGuaranteedFee.toLocaleString()} 时放行。` }
    }
    case 'renew': {
      if (!context.renewal) return { state: previous, changed: false, error: 'INVALID_TERMS', message: '缺少续约条件' }
      const id = `renewal:${state.membershipId}:${sequence}:${concern.id}`
      const promise = createRenewalPromise(id, state.membershipId, context.renewal.minWage, context.renewal.minYears, concern.id, sequence + 5)
      state.promises.renewals.push(promise)
      concern.status = 'discussing'
      concern.activePromiseId = promise.id
      return { state, changed: true, message: '球员愿意听取续约合同；需在 5 场正式比赛内实际签字兑现。', navigatesToContracts: true }
    }
    case 'lower-role': {
      const newRole = context.newRole as SatisfactionRole
      if (!newRole) return { state: previous, changed: false, error: 'INVALID_TERMS', message: '缺少新定位' }
      replaceSatisfactionRole(state, newRole)
      resolveSatisfactionConcern(state, concern.id, `dialogue:lower-role:${sequence}`)
      addRelationshipContribution(state, {
        sourceId: `dialogue:lower-role:${state.membershipId}:${concern.id}:${sequence}`,
        rootId: concern.id,
        points: 2,
        eventId: `dialogue:lower-role:${state.membershipId}:${concern.id}:${sequence}`,
        reasonCodes: ['role-renegotiated'],
      })
      return { state, changed: true, message: '双方同意调整定位，新的出场约定从下一场正式比赛起生效。', roleChangedTo: newRole }
    }
    case 'hard-reject': {
      concern.escalationApplied = true
      addRelationshipContribution(state, {
        sourceId: `dialogue:hard-reject:${state.membershipId}:${concern.id}:${sequence}`,
        rootId: concern.id,
        points: -6,
        eventId: `dialogue:hard-reject:${state.membershipId}:${concern.id}:${sequence}`,
        reasonCodes: ['hard-reject'],
        resolved: false,
      })
      if (concern.kind === 'blocked-transfer' || (state.band === 'critical' && (state.criticalStreak ?? 0) >= 3 && concern.status !== 'resolved')) {
        openSatisfactionTransferRequest(state, concern.id)
      }
      return { state, changed: true, message: '已强硬拒绝：关系下降，诉求保留；球员可能正式提出转会请求。' }
    }
  }
}

export function openSatisfactionTransferRequest(state: SatisfactionState, concernId: string): boolean {
  if (state.transferRequest?.status === 'active') return false
  const concern = state.concerns.find(item => item.id === concernId && item.status !== 'resolved')
  if (!concern) return false
  state.transferRequest = { concernId, opened: { ...state.clock }, status: 'active' }
  state.revision++
  return true
}

/** One overdue dialogue warning per concern; repeated matches must not compound the same penalty. */
export function escalateOverdueSatisfactionConcerns(state: SatisfactionState): boolean {
  let changed = false
  for (const concern of state.concerns) {
    if (concern.status === 'discussing' && concern.explainedUntilMatchSequence !== undefined
      && state.clock.matchSequence >= concern.explainedUntilMatchSequence && !concern.activePromiseId) {
      concern.status = 'open'
      concern.respondByMatchSequence = Math.max(concern.respondByMatchSequence, state.clock.matchSequence + 1)
      changed = true
    }
    if (concern.status !== 'open' || concern.escalationApplied) continue
    if (state.clock.matchSequence <= concern.respondByMatchSequence) continue
    concern.escalationApplied = true
    addRelationshipContribution(state, {
      sourceId: `concern-overdue:${concern.id}`,
      rootId: concern.id,
      points: -4,
      eventId: `concern-overdue:${concern.id}`,
      reasonCodes: ['concern-not-answered'],
      resolved: false,
    })
    changed = true
  }
  if (!state.transferRequest || state.transferRequest.status !== 'active') {
    const unresolved = state.concerns.find(concern => concern.status !== 'resolved')
    if (state.band === 'critical' && (state.criticalStreak ?? 0) >= 3 && unresolved) {
      if (openSatisfactionTransferRequest(state, unresolved.id)) changed = true
    }
  }
  return changed
}
