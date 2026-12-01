import { CROSS_TOTAL_ROUNDS, LEGEND_GROUP_ROUNDS, LEGEND_TOTAL_ROUNDS, groupedCupKnockoutSlots, shuffleSeasonCupTeams, type SeasonCup, type SeasonCupFixture } from '../game/season-cups.ts'

/** 展示节点只连接真实或可确定的签位；不会提前计算任何比赛结果。 */
export type CupBracketNode = {
  id: string
  round: number
  fixture?: SeasonCupFixture
  /** 两回合淘汰赛使用 leg1 / leg2 合并展示总比分与双回合赛果。 */
  leg1?: SeasonCupFixture
  leg2?: SeasonCupFixture
  leg2Round?: number
  tieTitle?: string
  byeTeam?: string
  homePlaceholder?: string
  awayPlaceholder?: string
  children?: [CupBracketNode, CupBracketNode]
}

function buildGroupCupKnockoutBracket(cup: SeasonCup): CupBracketNode | undefined {
  const groups = cup.groups
  if (!groups?.length) return undefined
  const firstKnockout = LEGEND_GROUP_ROUNDS + 1
  const slots = groupedCupKnockoutSlots(cup)
  const twoLegged = cup.dates.length >= LEGEND_TOTAL_ROUNDS
  if (twoLegged) {
    const finalRound = cup.crossFormatVersion === 1 ? CROSS_TOTAL_ROUNDS : LEGEND_TOTAL_ROUNDS
    if (cup.dates.length < finalRound) return undefined
    const makeTie = (round: number, index: number, tieTitle: string): CupBracketNode => {
      const leg1 = cup.rounds[round - 1]?.fixtures[index]
      const leg2 = cup.rounds[round]?.fixtures[index]
      return { id: leg2?.id ?? leg1?.id ?? `pending-${round}-${index}`, round, leg2Round: round + 1, leg1, leg2, tieTitle }
    }
    const firstTitle = slots.length === 8 ? '16 强 · 两回合' : '四分之一决赛 · 两回合'
    let nodes = slots.map(([g1, r1, g2, r2], index) => ({
      ...makeTie(firstKnockout, index, firstTitle),
      homePlaceholder: `${groups[g1]?.name ?? '? 组'}第 ${r1 + 1}`,
      awayPlaceholder: `${groups[g2]?.name ?? '? 组'}第 ${r2 + 1}`,
    }) as CupBracketNode)
    const matchesChildren = (fixture: SeasonCupFixture | undefined, left: CupBracketNode, right: CupBracketNode, reversed = false) => {
      const w0 = left.leg2?.played ? left.leg2.winnerId : undefined
      const w1 = right.leg2?.played ? right.leg2.winnerId : undefined
      return !fixture || ((!w0 || w0 === (reversed ? fixture.awayId : fixture.homeId)) && (!w1 || w1 === (reversed ? fixture.homeId : fixture.awayId)))
    }
    for (let round = firstKnockout + 2; round < finalRound; round += 2) {
      const next: CupBracketNode[] = []
      const title = nodes.length === 8 ? '四分之一决赛 · 两回合' : '半决赛 · 两回合'
      for (let i = 0; i < nodes.length; i += 2) {
        const left = nodes[i], right = nodes[i + 1]
        const node = makeTie(round, i / 2, title)
        if (!matchesChildren(node.leg1, left, right) || !matchesChildren(node.leg2, left, right, true)) return undefined
        next.push({ ...node, children: [left, right] })
      }
      nodes = next
    }
    if (nodes.length !== 2) return undefined
    const fixture = cup.rounds[finalRound - 1]?.fixtures[0]
    if (!matchesChildren(fixture, nodes[0], nodes[1])) return undefined
    return { id: fixture?.id ?? 'pending-final', round: finalRound, fixture, tieTitle: '决赛 · 单场', children: [nodes[0], nodes[1]] }
  }
  if (cup.dates.length < LEGEND_GROUP_ROUNDS + 3) return undefined
  const qfL1Round = firstKnockout
  const qfActual = cup.rounds[qfL1Round - 1]
  const winner = (node: CupBracketNode): string | undefined => node.fixture?.played ? node.fixture.winnerId : undefined
  let current: CupBracketNode[] = slots.map(([g1, r1, g2, r2], index) => {
    const fixture = qfActual?.fixtures[index]
    const g1Name = groups[g1]?.name ?? `${String.fromCharCode(65 + g1)} 组`
    const g2Name = groups[g2]?.name ?? `${String.fromCharCode(65 + g2)} 组`
    return {
      id: fixture?.id ?? `pending-${qfL1Round}-${index}`,
      round: qfL1Round,
      fixture,
      homePlaceholder: `${g1Name}第 ${r1 + 1}`,
      awayPlaceholder: `${g2Name}第 ${r2 + 1}`,
    }
  })
  for (let round = qfL1Round + 1; round <= cup.dates.length; round++) {
    if (!current.length || current.length % 2) return undefined
    const actual = cup.rounds[round - 1]
    const next: CupBracketNode[] = []
    for (let index = 0; index < current.length; index += 2) {
      const left = current[index], right = current[index + 1]
      const fixture = actual?.fixtures[index / 2]
      if (actual && !fixture) return undefined
      if (fixture && ((winner(left) && fixture.homeId !== winner(left)) || (winner(right) && fixture.awayId !== winner(right)))) return undefined
      next.push({ id: fixture?.id ?? `pending-${round}-${index / 2}`, round, fixture, children: [left, right] })
    }
    current = next
  }
  return current.length === 1 ? current[0] : undefined
}

/** 同一个公开抽签种子与晋级顺序可重建树的连接，但未知对手仍显示待定。 */
export function buildSeasonCupBracket(cup: SeasonCup, drawSeed: number | undefined): CupBracketNode | undefined {
  if (cup.groups?.length) return buildGroupCupKnockoutBracket(cup)
  const first = cup.rounds[0]
  if (!first || !Number.isFinite(drawSeed) || !cup.dates.length) return undefined
  let current: CupBracketNode[] = [
    ...first.byes.map((team, index) => ({ id: `bye-${index}-${team}`, round: 1, byeTeam: team })),
    ...first.fixtures.map(fixture => ({ id: fixture.id, round: 1, fixture })),
  ]
  const winner = (node: CupBracketNode): string | undefined => node.byeTeam ?? (node.fixture?.played ? node.fixture.winnerId : undefined)
  for (let round = 2; round <= cup.dates.length; round++) {
    if (!current.length || current.length % 2) return undefined
    const ordered = shuffleSeasonCupTeams(current, drawSeed!, cup.id, round)
    const actual = cup.rounds[round - 1]
    const next: CupBracketNode[] = []
    for (let index = 0; index < ordered.length; index += 2) {
      const left = ordered[index], right = ordered[index + 1]
      const fixture = actual?.fixtures[index / 2]
      if (actual && !fixture) return undefined
      // 遇到旧版或损坏的非同源签表，宁可退回真实赛程列表，也不画错晋级路径。
      if (fixture && ((winner(left) && fixture.homeId !== winner(left)) || (winner(right) && fixture.awayId !== winner(right)))) return undefined
      next.push({ id: fixture?.id ?? `pending-${round}-${index / 2}`, round, fixture, children: [left, right] })
    }
    current = next
  }
  return current.length === 1 ? current[0] : undefined
}
