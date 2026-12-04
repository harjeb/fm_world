/**
 * 巅峰/无尽对局的服务端复算核验。
 *
 * 联机时的对局仍由客户端跑完（教练会暂停、换人、喊话，结果依赖这些操作），
 * 所以服务器不采用客户端上报的比分，而是：
 *   1. 从**服务器保存的开球快照**重建这场比赛；
 *   2. 按战报里记录的、教练实际下达的指令（换人/心态/喊话/自动换人）在同样的 step 边界重放；
 *   3. 用复算出的比分与客户端战报比对，只有一致才承认这次通关。
 * 引擎自动决策（战术计划、AI 主教练、自动换人、自动喊话）带 `autoReason`，不重放。
 */
import { restoreEngine, type GameEngine } from '../src/game/pes/engine.ts'
import type { MatchState } from '../src/game/match/types.ts'
import type { ActiveMatchSave, GameState, MatchInstruction, MatchRecord, ShoutKind } from '../src/game/types.ts'

/** 复算步数上限：正常一场 2D 比赛几百个动作，这里给足余量防止死循环。 */
const MAX_REPLAY_STEPS = 400_000

/** 只保留教练实际下达的指令（引擎自动决策不重放）。 */
export function clientPeakInstructions(record: MatchRecord, active: ActiveMatchSave): MatchInstruction[] {
  const side = active.context.homeAway
  return (record.instructions ?? []).filter((item) =>
    item
    && !item.autoReason
    && (item.side === undefined || item.side === side)
    && (item.kind === 'sub' || item.kind === 'tactic' || item.kind === 'shout' || item.kind === 'auto_subs'),
  )
}

function applyInstruction(engine: GameEngine, instruction: MatchInstruction, side: 'home' | 'away'): void {
  switch (instruction.kind) {
    case 'sub':
      if (instruction.outId && instruction.inId) engine.substitute(instruction.outId, instruction.inId, side)
      return
    case 'tactic':
      if (instruction.mentality) engine.setTactics(instruction.mentality, side)
      return
    case 'shout':
      if (instruction.shoutKind) engine.shout(instruction.shoutKind as ShoutKind, side, instruction.targetPlayerId)
      return
    case 'auto_subs':
      if (instruction.plan) engine.setAutoSubs(instruction.plan, side)
      return
  }
}

/** 从开球快照重放整场；返回结束状态，没能正常结束则返回 null。 */
export function replayPeakMatch(kickoff: MatchState, active: ActiveMatchSave, instructions: MatchInstruction[]): MatchState | null {
  const engine = restoreEngine(structuredClone(kickoff), active.context.knockout ?? true)
  const side = active.context.homeAway
  const queue = [...instructions].sort((left, right) => left.step - right.step)
  let index = 0
  let guard = 0
  while (!engine.state.finished && guard++ < MAX_REPLAY_STEPS) {
    while (index < queue.length && queue[index].step <= engine.state.step) {
      applyInstruction(engine, queue[index], side)
      index++
    }
    engine.step()
  }
  return engine.state.finished ? engine.state : null
}

function outcomeOf(score: { home: number; away: number }, active: ActiveMatchSave): 'win' | 'draw' | 'loss' {
  const home = active.context.homeAway === 'home'
  const scored = home ? score.home : score.away
  const conceded = home ? score.away : score.home
  return scored === conceded ? 'draw' : scored > conceded ? 'win' : 'loss'
}

export type PeakReplayCheck = { ok: true; state: MatchState | null } | { ok: false; error: string }

/**
 * 用服务器开球快照复算并核对战报。
 * 老任务没有 `kickoffState`（本次升级之前开的比赛）时 `state` 为 null：调用方沿用原有校验，不做复算。
 */
export function verifyPeakRecord(
  active: ActiveMatchSave,
  record: MatchRecord,
): PeakReplayCheck {
  const kickoff = active.kickoffState as MatchState | undefined
  if (!kickoff) return { ok: true, state: null }
  const state = replayPeakMatch(kickoff, active, clientPeakInstructions(record, active))
  if (!state) return { ok: false, error: '巅峰对局未能按服务器快照复算完成，请刷新页面后重试' }
  if (state.score.home !== record.score.home || state.score.away !== record.score.away) {
    return { ok: false, error: '巅峰战报与服务器复算结果不一致，请刷新页面后重试' }
  }
  if (state.shootout && record.shootout && (state.shootout.home !== record.shootout.home || state.shootout.away !== record.shootout.away)) {
    return { ok: false, error: '点球大战比分与服务器复算结果不一致，请刷新页面后重试' }
  }
  // 有点球大战时常规时间可能打平，result 由点球决定，不再单独比对。
  if (!state.shootout && record.result !== outcomeOf(state.score, active)) {
    return { ok: false, error: '巅峰战报的胜负与服务器复算结果不一致，请刷新页面后重试' }
  }
  return { ok: true, state }
}

/** 供测试与调试：这个存档里是否已经有开球快照。 */
export function hasKickoffSnapshot(active: ActiveMatchSave | undefined): boolean {
  return !!active?.kickoffState
}

/** 供类型收窄：确认是巅峰对局。 */
export function isPeakActive(active: GameState['activeMatch']): active is ActiveMatchSave {
  return active?.context?.mode === 'peak'
}
