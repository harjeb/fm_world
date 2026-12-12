import { FORMATIONS } from './data/formations.ts'
import { matchConditionLoss } from './condition.ts'
import { effectiveTemperatureConditionScale, matchEnvironmentPhysics, temperatureBandOf, type MatchEnvironment } from './match/environment.ts'
import { STYLES, type StyleId } from './pes/tactics.ts'
import type { FormationId, SeasonState } from './types.ts'

export function matchPreparation(environment?: MatchEnvironment, weatherStage?: number, home = false) {
  const scale = effectiveTemperatureConditionScale(matchEnvironmentPhysics(environment).conditionLossScale, weatherStage, home)
  const band = temperatureBandOf(environment?.temperature)
  const advice: string[] = []
  if (band === 'hot' || band === 'scorching') advice.push('避免持续高压，预留换人名额给边路和中场，60 分钟后检查体能。')
  if (band === 'freezing' || band === 'cold') advice.push('低温影响起步和接球，缩短接应距离，减少身后追防。')
  if ((environment?.windSpeed ?? 0) >= 8) advice.push('强风影响高球落点，优先地面推进和低平球传中。')
  if (environment?.surface === 'mud' || environment?.surface === 'sand') advice.push('场地拖慢地滚球，前场增加近距离接应，避免横传被断。')
  return { advice, loss: Math.round(matchConditionLoss(90, scale)) }
}

export function opponentReport(season: SeasonState, opponentId: string, ownId: string, options: {
  formation?: FormationId; style?: StyleId; beforeRound?: number; rosterIds?: ReadonlySet<string>
} = {}) {
  const played = season.fixtures.filter(f => f.played && f.score && f.round < (options.beforeRound ?? Infinity)
    && (f.homeId === opponentId || f.awayId === opponentId)).sort((a, b) => b.round - a.round)
  const recent = played.slice(0, 5)
  const form: { round: number; gf: number; ga: number; result: string }[] = []
  const leaders = new Map<string, { id: string; name: string; goals: number; assists: number }>()
  const shapes = new Map<string, number>()
  for (const f of recent) {
    const home = f.homeId === opponentId
    const gf = home ? f.score!.home : f.score!.away
    const ga = home ? f.score!.away : f.score!.home
    form.push({ round: f.round, gf, ga, result: gf > ga ? '胜' : gf < ga ? '负' : '平' })
    const shape = f.formations?.[home ? 0 : 1]
    if (shape) shapes.set(shape, (shapes.get(shape) ?? 0) + 1)
    for (const stat of [...(f.scorers ?? []), ...(f.assisters ?? [])]) {
      if (stat.teamId ? stat.teamId !== opponentId : !options.rosterIds?.has(stat.playerId)) continue
      if (options.rosterIds?.size && !options.rosterIds.has(stat.playerId)) continue
      const p = leaders.get(stat.playerId) ?? { id: stat.playerId, name: stat.name, goals: 0, assists: 0 }
      if ('goals' in stat) p.goals += stat.goals
      else p.assists += stat.assists
      leaders.set(p.id, p)
    }
  }
  const threats = [...leaders.values()].sort((a, b) => b.goals + b.assists - a.goals - a.assists || b.goals - a.goals).slice(0, 3)
  const gf = form.reduce((n, f) => n + f.gf, 0)
  const ga = form.reduce((n, f) => n + f.ga, 0)
  const meeting = played.find(f => f.homeId === ownId || f.awayId === ownId)
  const headToHead = meeting && (meeting.homeId === ownId ? `${meeting.score!.home}:${meeting.score!.away}` : `${meeting.score!.away}:${meeting.score!.home}`)
  const [shape, count] = [...shapes].sort((a, b) => b[1] - a[1])[0] ?? [options.formation, 0]
  const formation = shape && (FORMATIONS[shape as FormationId]?.label ?? shape)
  const advice: string[] = []
  switch (options.style) {
    case 'highPress': advice.push('对方高位逼抢，门将出球优先找边路，避开中路第一道压迫。'); break
    case 'wingPlay': case 'longBall': advice.push('注意边路传中与中锋争顶，安排后腰保护第二落点。'); break
    case 'parkBus': case 'catenaccio': advice.push('对方倾向低位防守，拉开宽度，利用倒三角寻找禁区前沿空当。'); break
    case 'directCounter': case 'fluidCounter': advice.push('防范快速反击，避免两侧边后卫同时压上。'); break
    case 'tikiTaka': case 'control': case 'verticalTiki': advice.push('封锁中路接球点，迫使对手向边线转移。'); break
  }
  if (recent.length >= 3 && ga >= recent.length * 2) advice.push('对手近期场均丢球至少 2 个，开局可提高进攻节奏。')
  if (recent.length >= 3 && gf >= recent.length * 2) advice.push('对手近期场均至少进 2 球，留一名中场保护中卫身前。')
  if (threats[0]) advice.push(threats[0].goals >= threats[0].assists ? `限制${threats[0].name}在禁区内接球转身。` : `切断${threats[0].name}与锋线的传球路线。`)
  return { form, gf, ga, threats, formation, count, headToHead, style: options.style && STYLES[options.style]?.name, advice }
}
