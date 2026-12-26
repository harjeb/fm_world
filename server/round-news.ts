import type { Fixture, MarketReport, WorldState } from '../src/game/types.ts'
import { matchEdition, transferEdition, type Story } from '../src/game/football-news.ts'
import { computeWorldTable, worldDivisionLabel } from '../src/game/world.ts'
import { ffpDeductionsForTable } from '../src/game/ffp.ts'
import { type NewsDesk, type NewsItem } from './news-desk.ts'
import { seasonRoundKickoff } from '../src/game/season-cups.ts'
import { LEAGUE_REALTIME_MS } from '../src/game/match/time.ts'
import { ROUND_INTERVAL_MS } from '../src/game/calendar.ts'

/** 从已公开的全服赛果定稿；每区仅保留最新一期。写时复制，避免修改已发给账号的快照。 */
export function publishRoundNews(world: WorldState, deals: MarketReport[], now: number, desk?: NewsDesk): boolean {
  const names = new Map(world.clubs.map(c => [c.id, c.name]))
  let changed = false
  for (const d of world.divisions) {
    const id = d.divisionId
    if (!id || d.index !== world.seasonIndex) continue
    const current = world.newsEditions?.[id]
    const last = current?.season === d.index ? current.round : 0
    let round = 0
    for (const f of d.fixtures) if (f.played && f.score && f.round > last) round = Math.max(round, f.round)
    while (round > last) {
      const fixtures = d.fixtures.filter(f => f.round === round)
      if (fixtures.length && fixtures.every(f => f.played && f.score) && seasonRoundKickoff(d, round) + LEAGUE_REALTIME_MS <= now) break
      round--
    }
    if (round <= last) continue
    const cutoff = seasonRoundKickoff(d, round) + LEAGUE_REALTIME_MS
    const from = round === 1 ? cutoff - ROUND_INTERVAL_MS : seasonRoundKickoff(d, round - 1) + LEAGUE_REALTIME_MS
    const clubs = new Set(d.clubIds?.map(team => names.get(team)))
    const deal = deals.filter(t => t.at > from && t.at <= cutoff && t.club && t.amount > 0 &&
      (clubs.has(t.club) || (t.seller && clubs.has(t.seller)))).sort((a, b) => b.at - a.at)[0]
    const transfers = deal ? transferEdition([deal]) : []
    const takeovers = current?.season === d.index
      ? current.transfers.filter(item => item.angle === '财团突发' && item.at > from)
      : []
    const fixtures = d.fixtures.map(f => f.round <= round ? f : { round: f.round, homeId: f.homeId, awayId: f.awayId, played: false, isPlayer: false })
    const table = computeWorldTable(d.clubIds ?? d.table.map(r => r.teamId), fixtures, names, ffpDeductionsForTable(world.ffpDeductionsByClub))
    const sources = desk && new Map<Story, Fixture>()
    const matches = matchEdition({ ...d, fixtures, table }, names, true, sources).slice(0, 4 - transfers.length)
    const edition = { season: d.index, round, matches, transfers: [...transfers, ...takeovers] }
    world.newsEditions = { ...world.newsEditions, [id]: edition }
    if (desk && sources) {
      const standing = (name: string) => {
        const index = table.findIndex(row => names.get(row.teamId) === name)
        if (index < 0) return
        const { points, won, drawn, lost, gf, ga } = table[index]
        return { rank: index + 1, points, won, drawn, lost, gf, ga }
      }
      const items: NewsItem[] = matches.map((story, index) => {
        const f = sources.get(story)!
        const home = names.get(f.homeId) ?? f.homeId, away = names.get(f.awayId) ?? f.awayId
        return {
          id: index, kind: 'match', angle: story.angle, summary: story.detail, home, away,
          score: `${f.score!.home}:${f.score!.away}`, homeTable: standing(home), awayTable: standing(away),
          scorers: f.scorers?.map(({ name, goals }) => ({ name, goals })),
          assists: f.assisters?.map(({ name, assists }) => ({ name, assists })),
          ...desk.details(f.matchId),
        }
      })
      if (deal?.club) {
        const { club, playerName, amount, seller, age, value, bidders } = deal
        items.push({ id: items.length, kind: 'transfer', angle: transfers[0].angle, club, playerName, amount,
          seller, age, value, bidders, method: deal.kind, buyerTable: standing(club) })
      }
      desk.submit(id, worldDivisionLabel(world, id), edition, items)
    }
    changed = true
  }
  return changed
}
