import type { TourGame as GameState } from './tours/model.ts'
import { loadPveContent } from './pve-content.ts'
import { ensureClubCosmetics, unlockClubTitle, unlockKitReward, unlockNameStyle } from './club-cosmetics.ts'
import { SUPER_LEAGUE_KIT_REWARDS } from './data/kit-rewards.ts'
import { splitSeed } from './rng.ts'
import { camp, chooseManual, chooseService, expeditionGrade, keepsake, newExpedition } from './tours/expedition.ts'
import { leagueHonours, missingLegends, registerLeague } from './tours/league.ts'
import { arrangeTour, play } from './tours/match.ts'
import { DYNASTY_ENABLED, requireTour, type Tours, type TourRequest } from './tours/model.ts'

export type { TourAction, TourMode, TourRequest } from './tours/model.ts'
export const tourSeason = (game: GameState) => game.world?.seasonIndex ?? game.season.index

// Older clients may neither grant a tour reward nor remove an earned one via a general save.
export function preserveTourUnlocks(saved: GameState, incoming: GameState) {
  if (!incoming.cosmetics) {
    incoming.cosmetics = structuredClone(saved.cosmetics)
    return
  }
  const next = ensureClubCosmetics(incoming)
  const slots = [
    ['unlockedTitles', 'equippedTitle', 'tour_legend'],
    ['unlockedTitles', 'equippedTitle', 'tour_dynasty'],
    ['unlockedKitPatterns', 'equippedKitPattern', 'tour_away'],
    ['unlockedKitDecals', 'equippedKitDecal', 'kd_tour_shield'],
    ['unlockedNameStyles', 'equippedNameStyle', 'myth'],
  ] as const
  for (const [key, selected, id] of slots) {
    const known: readonly string[] = saved.cosmetics?.[key] ?? []
    const items: string[] = next[key]!
    if (known.includes(id)) {
      if (!items.includes(id)) items.push(id)
    } else {
      for (let i = items.length - 1; i >= 0; i--) if (items[i] === id) items.splice(i, 1)
      if (next[selected] === id) delete next[selected]
    }
  }
}

export function syncTourHonours(game: GameState) {
  const state = game.tours
  if (!state) return
  const points = leagueHonours(state.superLeague)?.points ?? 0
  for (const [threshold, reward] of SUPER_LEAGUE_KIT_REWARDS) if (points >= threshold) unlockKitReward(game, reward)
  if (points >= 24) unlockClubTitle(game, 'tour_legend')
  if (points >= 28) unlockNameStyle(game, 'myth')
  if (expeditionGrade(state.scores) === 3) unlockClubTitle(game, 'tour_dynasty')
}

export function tourSnapshot(game: GameState): GameState {
  return {
    seed: game.seed,
    clubName: game.clubName,
    season: { index: tourSeason(game), startedAt: game.season.startedAt },
    roster: game.roster,
    lineup: game.lineup,
    tours: game.tours,
    activeMatch: !!game.activeMatch,
  }
}

export async function simulateTour(game: GameState, action: TourRequest, at = Date.now()) {
  requireTour(action.type === 'play')
  if (action.mode === 'superLeague' || action.mode === 'sparring') await loadPveContent()
  const result = applyTour(game, action, at)
  requireTour(result.ok && game.tours, result.error)
  return game.tours
}

export const graceDeadline = (game: GameState) => game.season.startedAt + 30 * 60 * 1000

export function toursFor(game: GameState, at = Date.now()): Tours {
  const season = tourSeason(game)
  const old = game.tours
  // A retired checkpoint must not lock league play or extend the previous season.
  const live = !DYNASTY_ENABLED && (old?.live?.mode === 'free' || old?.live?.mode === 'expedition')
    ? undefined
    : old?.live
  if (old?.season === season) return live === old.live ? old : { ...old, live }
  // A committed checkpoint may finish exactly one previous-season match. No new kickoffs.
  if (
    old?.season === season - 1 &&
    (live?.mode === 'superLeague' || live?.mode === 'expedition') &&
    at < graceDeadline(game)
  )
    return old
  const archive = old
    ? [
        ...old.archive,
        {
          season: old.season,
          scores: old.scores,
          grade: expeditionGrade(old.scores),
          league: leagueHonours(old.superLeague),
        },
      ]
    : []
  return {
    version: 1,
    season,
    revision: old?.revision ?? 0,
    archive,
    scores: [],
    records: old?.records ?? [],
    keepsakes: old?.keepsakes,
    free: old?.free,
    live: live?.mode === 'free' ? live : undefined,
    replay: old?.replay,
  }
}

function dispatch(game: GameState, tours: Tours, a: TourRequest) {
  const { mode } = a
  requireTour(typeof mode === 'string' && ['free', 'expedition', 'superLeague', 'sparring'].includes(mode), '未知挑战')
  requireTour(DYNASTY_ENABLED || (mode !== 'free' && mode !== 'expedition'), '该挑战已下线，请刷新挑战页')
  requireTour(!tours.live || (tours.live.mode === mode && a.type === 'play'), '请先继续完成已开球的比赛')
  const run = tours[mode]
  if (a.type === 'begin') {
    if (mode === 'expedition' || mode === 'free') {
      requireTour(!run || run.stage === 'ended', '请先结束当前远征')
      const free = mode === 'free',
        volume = free ? tours.revision % 3 : tours.scores.length
      requireTour(volume < 3, '本赛季三卷已全部使用')
      tours[mode] = newExpedition(
        tours.season,
        volume,
        free ? splitSeed(game.seed, 'free:' + tours.revision) : undefined,
      )
      if (!free) tours.scores.push(0)
    } else {
      if (mode === 'superLeague') {
        requireTour(!missingLegends(game).length, '需要先完成 SSS 十队挑战')
        requireTour(
          !tours.superLeague || (tours.superLeague.round === 0 && tours.superLeague.stage === 'ready'),
          '本季已正式参赛',
        )
      } else requireTour(a.slot !== undefined, '请选择演练对手')
      tours[mode] = registerLeague(
        game,
        tours.season,
        a.players,
        mode === 'sparring' ? a.slot : undefined,
        tours.revision,
      )
    }
    return
  }
  if (a.type === 'remember') {
    requireTour(run && 'matches' in run)
    tours.keepsakes = [keepsake(run, a, mode === 'free'), ...(tours.keepsakes ?? [])].slice(0, 12)
    return
  }
  requireTour(run && run.stage !== 'ended', '没有进行中的挑战')
  if (a.type === 'quit') {
    if (mode === 'superLeague' && tours.superLeague?.round === 0) delete tours.superLeague
    else {
      run.stage = 'ended'
      run.reason = '已放弃 · 本次成绩封存'
    }
    return
  }
  if (a.type === 'play') {
    if (!tours.live && mode === 'superLeague' && tours.superLeague?.round === 0) {
      const current = registerLeague(
        game,
        tours.season,
        run.team.players.map((p) => p.id),
      )
      const changed = current.team.players.some((p, i) => {
        const old = run.team.players[i]
        return (
          p.version !== old.version ||
          JSON.stringify([p.attrs, p.skills, p.styleImprint, p.detailedPositions]) !==
            JSON.stringify([old.attrs, old.skills, old.styleImprint, old.detailedPositions])
        )
      })
      requireTour(!changed, '报名球员已发生变化，请撤回草稿后重新报名')
    }
    play(tours, mode, run, a)
    return
  }
  if (a.type === 'lineup') {
    requireTour(run.stage === 'ready')
    if ('matches' in run && a.manuals !== undefined) {
      const ids = a.manuals
      requireTour(
        Array.isArray(ids) &&
          ids.length <= 2 &&
          new Set(ids).size === ids.length &&
          ids.every((id) => run.manuals.includes(id)),
        '最多装备两本已取得的手册',
      )
      run.equipped = ids
    }
    arrangeTour(run, a)
    return
  }
  requireTour('matches' in run)
  if (a.type === 'service') chooseService(run, a)
  else if (a.type === 'manual') chooseManual(run, a)
  else if (a.type === 'camp') camp(run, a)
  else requireTour(false)
  if (run.stage === 'ready') arrangeTour(run)
}

// Both clients use this reducer. A rejected choice cannot partially mutate a saved run.
export function applyTour(game: GameState, input: unknown, at = Date.now()): { ok: boolean; error?: string } {
  try {
    const a = input as TourRequest
    const current = toursFor(game, at)
    requireTour(current.season >= 6, '挑战从 S6 开放')
    requireTour(a?.season === current.season && a.revision === current.revision, '挑战进度已更新，请刷新后继续')
    requireTour(!game.activeMatch, '请先结束当前比赛')
    const draft = structuredClone(current)
    dispatch(game, draft, a)
    draft.revision++
    game.tours = draft
    syncTourHonours(game)
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '挑战操作失败' }
  }
}
