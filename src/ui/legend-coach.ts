import { legendCoachCeilingBonus, legendCoachForClub, legendCoachShoutMultiplier, type CoachShoutCondition } from '../game/legend-coaches.ts'
import { ACTIVITIES, GK_ONLY_ACTIVITIES } from '../game/training-calendar.ts'
import { panel, tag } from './components.ts'
import { attrLabel, esc } from './format.ts'
import { tipAttrs } from './tooltip.ts'

const CONDITION: Record<CoachShoutCondition, string> = {
  always: '不限比分', behind: '落后时', notLeading: '未领先时', leading: '领先时',
  behindOrConceded: '落后或刚失球时', conceded: '刚失球时', young: '对 23 岁及以下球员', booked: '对身背黄牌球员',
}
const ACTIVITIES_BY_ID = new Map([...ACTIVITIES, ...GK_ONLY_ACTIVITIES].map((item) => [item.id, item.label]))

export function legendCoachCommandBadge(clubId: string | undefined): string {
  const coach = legendCoachForClub(clubId)
  if (!coach) return ''
  const { command } = coach
  return `<span ${tipAttrs(`传奇教练 · ${coach.name}`, `临场指挥：${command.name}（${CONDITION[command.condition]}）`)}>${tag(esc(`${coach.name} · ${command.name}`), command.tier === 'rainbow' ? 'skill-rainbow' : 'gold')}</span>`
}

export function legendCoachPanel(clubId: string | undefined, trainingOnly = false): string {
  const coach = legendCoachForClub(clubId)
  if (!coach) return ''
  const { training, command } = coach
  const skillTag = (name: string, tier: 'gold' | 'rainbow') => tag(esc(name), tier === 'rainbow' ? 'skill-rainbow' : 'gold')
  const activities = training.activities.map((id) => ACTIVITIES_BY_ID.get(id) ?? id).join('、')
  const growthAttrs = training.attrs.map(attrLabel).join('、')
  const matchAttrs = command.attrs.map(attrLabel).join('、')
  const keeper = command.keeperAttrs?.map(attrLabel).join('、')
  const quality = training.perfectBonus ? `；体力 ≥ 60 时完美成功率 +${Math.round(training.perfectBonus * 100)} 个百分点` : ''
  return panel(`传奇教练 · ${esc(coach.name)}`, `
    <p><b>培养提升</b> ${skillTag(training.name, training.tier)} <b>全主属性培养上限 +${legendCoachCeilingBonus(clubId)}</b></p>
    <p class="hint">${training.maxAge === undefined ? '' : `限 ${training.maxAge} 岁及以下 · `}${training.outfieldOnly ? '外场球员 · ' : ''}${esc(activities)}：${esc(growthAttrs)}基础成长 +${Math.round(training.growth * 100)}%${quality}。并同步小幅提升无形特质天花板。</p>
    ${trainingOnly ? '' : `<p><b>临场指挥</b> ${skillTag(command.name, command.tier)} <b>所有喊话的正向主属性效果 ×${legendCoachShoutMultiplier(command.tier)}</b></p>
    <p class="hint">${CONDITION[command.condition]}，正向反应强化${esc(matchAttrs)}${keeper ? `（门将：${esc(keeper)}）` : ''} ×${command.multiplier}${command.cap ? `，最高 +${command.cap}` : ''}${command.minutes ? `，持续 ${command.minutes} 分钟` : ''}。与同属性基础效果取高，不叠加。</p>`}
  `, { className: 'legend-coach-panel' })
}
