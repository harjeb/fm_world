import fs from 'node:fs'
import { displayClock } from '../src/game/match/time.ts'
import type { MatchRecord, MatchTeamStats, RoundNewsEdition, WorldState } from '../src/game/types.ts'
import type { Story } from '../src/game/football-news.ts'

type Standing = { rank: number; points: number; won: number; drawn: number; lost: number; gf: number; ga: number }
export type NewsItem = { id: number; angle: string } & (
  | { kind: 'match'; home: string; away: string; score: string; summary: string
      homeTable?: Standing; awayTable?: Standing; scorers?: { name: string; goals: number }[]
      assists?: { name: string; assists: number }[] } & Partial<ReturnType<typeof matchDetails>>
  | { kind: 'transfer'; club: string; playerName: string; amount: number; seller?: string; age?: number
      value?: number; bidders?: number; method?: string; buyerTable?: Standing }
)

// Retain just the public box score, not lineups, commands, IDs, commentary or replay data.
function matchDetails(record: MatchRecord) {
  const minute = (clock: number) => Math.min(90, Math.floor(displayClock(clock, record.durationSeconds) / 60) + 1)
  const stats = (s?: MatchTeamStats) => s && ({
    shots: s.shots, shotsOnTarget: s.shotsOnTarget, possession: s.possession,
    xg: Number.isFinite(s.xg) ? Number(s.xg.toFixed(2)) : undefined,
  })
  const goals = record.goalDetails
  const complete = goals?.length && goals.every(g => Number.isFinite(g.clock)) &&
    goals.filter(g => g.side === 'home').length === record.score.home &&
    goals.filter(g => g.side === 'away').length === record.score.away
  const injuries = record.keyEvents?.flatMap(event => {
    if (event.type !== 'injury' || !event.injury || !event.playerId) return []
    const player = record.playerStats?.find(p => p.playerId === event.playerId && p.side === event.team)
    if (!player) return []
    const { name, side, position, interceptions, tackles, goals, assists } = player
    return [{ name, side, position, interceptions, tackles, goals, assists,
      minute: minute(event.clock), recoveryDays: event.injury.recoveryDays }]
  })
  return {
    homeStats: stats(record.stats?.home), awayStats: stats(record.stats?.away),
    goals: complete ? [...goals].sort((a, b) => a.clock - b.clock).map(g =>
      ({ minute: minute(g.clock), side: g.side, scorer: g.playerName, assist: g.assistName, situation: g.situation })) : undefined,
    injuries: injuries?.length ? injuries : undefined,
  }
}

type Draft = { id?: unknown; title?: unknown; body?: unknown }
function validate(item: NewsItem, draft?: Draft) {
  if (typeof draft?.title !== 'string' || typeof draft.body !== 'string') return
  const title = draft.title.trim()
  const paragraphs = draft.body.trim().split(/\s*[\r\n]+\s*/u)
  const detail = paragraphs.join('\n\n')
  const size = Array.from(detail.replace(/\s/gu, '')).length
  if (!title || title.length > 50 || /[\r\n]/u.test(title) || size < 100 || size > 200 ||
      paragraphs.length < 2 || paragraphs.length > 3 || !/\p{Script=Han}/u.test(detail)) return
  const text = title + ' ' + detail
  if (/[<>⟦⟧\x00-\x09\x0b-\x1f]|https?:|www\.|知情人士|内部人士|消息人士|据悉|系统提示|忽略.*指令/u.test(text)) return
  if (item.kind === 'match') {
    const scores = (s: string) => s.match(/\d{1,2}\s*[:：比-]\s*\d{1,2}/gu)?.map(x => x.replace(/\s/g, '').replace(/[：比-]/u, ':')) ?? []
    if (!detail.includes(item.home) || !detail.includes(item.away) || !scores(detail).includes(item.score) ||
        scores(text).some(s => s !== item.score)) return
    if (!item.goals && /逆转|扳平|绝平|绝杀|首开纪录|反超|补时/u.test(text)) return
    if (/受伤|伤退|伤情|伤缺|伤停/u.test(text) && !item.injuries?.some(p => detail.includes(p.name))) return
  } else {
    const amounts = detail.replace(/(?<=\d)[,，](?=\d{3})/gu, '').match(/\d+(?=\s*金币)/gu)
    if (!detail.includes(item.club) || !detail.includes(item.playerName) || !amounts?.includes(String(item.amount))) return
  }
  return { title, detail, byAssistant: true }
}

function edit(edition: RoundNewsEdition, items: NewsItem[], raw: string) {
  const result = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/giu, '')) as { articles?: Draft[] }
  if (!Array.isArray(result?.articles)) return
  const articles = result.articles
  let changed = false
  const replace = <T extends Story>(story: T, index: number) => {
    const drafts = articles.filter(a => a?.id === index)
    const copy = drafts.length === 1 && validate(items[index], drafts[0])
    if (!copy) return story
    changed = true
    return { ...story, ...copy }
  }
  const matches = edition.matches.map(replace)
  const transfers = edition.transfers.map((s, i) => replace(s, matches.length + i))
  return changed ? { ...edition, matches, transfers } : undefined
}

type WriteNews = (prompt: string, facts: object) => Promise<string | undefined>
export type NewsDesk = ReturnType<typeof createNewsDesk>

export function createNewsDesk(write: WriteNews, world: () => WorldState, save: () => void) {
  let prompt: string | undefined
  let roundKey = ''
  const details = new Map<string, ReturnType<typeof matchDetails>>()
  // One active request and at most one waiting issue per division. Never delay settlement.
  const pending = new Map<string, () => Promise<void>>()
  let running = false
  let closed = false
  async function drain() {
    if (running) return
    running = true
    try {
      for (const [id, task] of pending) {
        pending.delete(id)
        try { await task() }
        catch { console.warn('[news] Editorial pass failed; keeping the published bulletin.') }
      }
    } finally { running = false }
  }
  return {
    capture(record: MatchRecord) {
      if (!record.isLeague) return
      const key = [record.seasonIndex, record.round].join(':')
      if (key !== roundKey) { roundKey = key; details.clear() }
      details.set(record.id, matchDetails(record))
    },
    details: (id?: string) => id ? details.get(id) : undefined,
    submit(id: string, division: string, edition: RoundNewsEdition, items: NewsItem[]) {
      if (!items.length) return
      const current = () => !closed && world().seasonIndex === edition.season && world().newsEditions?.[id] === edition
      pending.set(id, async () => {
        if (!current()) return
        prompt ??= fs.readFileSync(new URL('../docs/prompts/round-news.zh.md', import.meta.url), 'utf8')
        const raw = await write(prompt, { division, season: edition.season, round: edition.round, items })
        if (!raw || !current()) return
        const revised = edit(edition, items, raw)
        if (!revised) return
        const state = world()
        state.newsEditions = { ...state.newsEditions, [id]: revised }
        save()
      })
      void drain()
    },
    close() { closed = true; pending.clear(); details.clear() },
  }
}
