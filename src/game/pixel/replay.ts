import { buildHighlight3DClipsFromRecord, type Highlight3DClip } from '../highlight-3d.ts'
import type { MatchRecord } from '../types.ts'
import { displayMinuteLabel } from '../match/time.ts'

export function pixelClips(record: MatchRecord) {
  const kits = { home: '#4ade80', away: '#16803d' }
  const goals = record.goalDetails ?? []
  const clips: Highlight3DClip[] = []
  const base = { ...record, keyEvents: [] }
  goals.forEach((g, i) => {
    if (
      !g ||
      !Number.isFinite(g.clock) ||
      !Number.isFinite(g.origin?.x) ||
      !Number.isFinite(g.origin?.y) ||
      !Number.isFinite(g.distance) ||
      !g.target ||
      !g.playerName ||
      !g.playerId
    )
      return
    const [clip] = buildHighlight3DClipsFromRecord({ ...base, id: record.id + '/g/' + i, goalDetails: [g] }, kits)
    clips.push({ ...clip, goalIndex: i })
  })
  let extras = clips.length ? 2 : 4
  for (const e of record.keyEvents ?? []) {
    if (!extras || e.shootoutKick || e.team === 'none' || !Number.isFinite(e.clock)) continue
    const save = e.type === 'save'
    if (!save && !(e.type === 'miss' && /(?:击中|打中|撞上|砸中)(?:了)?(?:门柱|横梁)/.test(e.text))) continue
    const event = save
      ? { ...e, team: e.team === 'home' ? ('away' as const) : ('home' as const), text: '进攻球员 射门' }
      : e
    const [c] = buildHighlight3DClipsFromRecord(
      { ...base, id: record.id + '/e/' + e.seq, goalDetails: [], keyEvents: [event] },
      kits,
    )
    clips.push(c)
    extras--
  }
  const complete =
    clips.filter((c) => c.isGoal).length === goals.length &&
    (['home', 'away'] as const).every((side) => goals.filter((g) => g.side === side).length === record.score[side])
  const score = { home: 0, away: 0 }
  return clips
    .sort((a, b) => a.clock - b.clock)
    .map((c, index) => {
      const scoreBefore = { ...score }
      if (c.isGoal) score[c.side]++
      const label = displayMinuteLabel(c.clock, record.durationSeconds ?? 600)
      return {
        ...c,
        index,
        scoreBefore,
        scoreAfter: { ...score },
        complete,
        label,
        caption: c.isGoal ? goals[c.goalIndex!].playerName : c.kind === 'save' ? '扑救' : '中框',
      }
    })
}
