import { PLAYABLE_PROFICIENCY } from '../src/game/ca.ts'
import { ATTR_META, POSITION_LABELS } from '../src/game/data/attributes.ts'
import { FORMATIONS } from '../src/game/data/formations.ts'
import type { ChatAttachment, ChatSharedCard, ChatSharedLineup, ChatSharedMatch, ChatSharedTactics } from '../src/game/chat.ts'
import { lineupMatchup } from '../src/game/lineup-matchup.ts'
import { assistantCardDetails } from './chat-assistant-context.ts'
import { normalizeFaqQuestion, type ApprovedReply } from './chat-assistant-faq.ts'

type AnalysisKind = 'card' | 'match' | 'lineup' | 'tactics'

function analysisKind(question: string): AnalysisKind | 'any' | undefined {
  if (/^(?:分析|点评|看看|复盘)(?:一下|下)?(?:这个|这份)?$/u.test(question)) return 'any'
  if (/^(?:(?:分析|点评|评价|评估|看看)(?:一下|下)?(?:这张|这个|我的)?(?:球员卡|角色卡|卡片|卡)|(?:这张|这个|我的)?(?:球员卡|角色卡|卡片|卡)(?:怎么样|好不好用|怎么用|适合什么位置))$/u.test(question)) return 'card'
  if (/^(?:(?:分析|点评|复盘|看看)(?:一下|下)?(?:我的|刚才的|刚才那场|刚结束的|上一场|上场|这场|这份|这个)?(?:比赛(?:结果)?|联赛|战报|比分)|(?:我)?(?:为啥|为什么)(?:我)?(?:会)?(?:输|赢|打平)(?:了)?|(?:这场比赛|这场球|这场)(?:打得怎么样|为什么(?:会)?(?:输|赢|打平)(?:了)?|怎么输的|怎么赢的|差在哪(?:里)?))$/u.test(question)) return 'match'
  if (/^(?:(?:分析|点评|看看|优化)(?:一下|下)?(?:我的|这套|这个|这份|当前)?(?:首发(?:阵容)?|阵容|排兵布阵)|(?:我的|这个|这套|当前)?(?:首发(?:阵容)?|阵容)(?:怎么样|怎么(?:排|调|改|优化)|有什么问题|缺什么))$/u.test(question)) return 'lineup'
  if (/^(?:(?:分析|点评|看看|优化)(?:一下|下)?(?:我的|这套|这个|当前)?(?:战术|阵型)|(?:这套|这个|我的|当前)?(?:战术|阵型)(?:怎么样|怎么(?:调|改|优化)|有什么问题))$/u.test(question)) return 'tactics'
  return undefined
}

const reply = (id: string, topic: string, text: string): ApprovedReply => ({ id, topic, text })
const finite = (n: number): number => Number.isFinite(n) ? Math.max(0, n) : 0
const whole = (n: number): number => Math.round(finite(n))

function matchReplies(match: ChatSharedMatch): ApprovedReply[] {
  // No customized team or player names sent to either model. Everything below comes from the shared stats.
  const score = `${whole(match.score.home)}–${whole(match.score.away)}`
  const shootout = match.shootout ? `（点球 ${whole(match.shootout.home)}–${whole(match.shootout.away)}）` : ''
  const [homeXg, awayXg] = match.stats.xg.map(finite)
  const [homeShots, awayShots] = match.stats.shots.map(whole)
  const [homeOn, awayOn] = match.stats.shotsOnTarget.map(whole)
  const [homePoss, awayPoss] = match.stats.possession.map(n => Math.min(100, whole(n)))
  const title = `按主队在前：比分 ${score}${shootout}，xG ${homeXg.toFixed(2)}–${awayXg.toFixed(2)}，射门 ${homeShots}–${awayShots}（射正 ${homeOn}–${awayOn}）。`
  const xgDiff = homeXg - awayXg
  const scoreDiff = match.score.home - match.score.away
  const missedAdvantage = Math.abs(xgDiff) >= 0.35 && Math.sign(xgDiff) * scoreDiff <= 0
  const opportunities = missedAdvantage
    ? `${xgDiff > 0 ? '主队' : '客队'}的累计 xG 更高但没赢，说明机会质量优势没有转化成胜果；仅凭汇总数据不能确定原因。`
    : Math.abs(xgDiff) < 0.35
    ? '双方累计 xG 接近，机会质量差距不大；仅凭比分不能判断哪套战术更强。'
    : `${xgDiff > 0 ? '主队' : '客队'}的累计 xG 更高，创造的机会总体质量更好；统计不足以确定具体原因。`
  const possessionSide = homePoss >= 56 && homeShots < awayShots ? '主队' : awayPoss >= 56 && awayShots < homeShots ? '客队' : undefined
  const lowOn = homeShots >= 5 && homeOn / homeShots < 0.35 ? '主队' : awayShots >= 5 && awayOn / awayShots < 0.35 ? '客队' : undefined
  const followUp = possessionSide
    ? `控球 ${homePoss}%–${awayPoss}%。${possessionSide}控球占优但射门更少，控球优势没有转化为更多射门；汇总数据不足以判断具体战术原因。`
    : lowOn ? `${lowOn}射正率偏低；已有数据能说明射正结果，但不足以判断射门位置和受压情况。`
      : '现有比分、射门、射正和 xG 不足以认定具体失球原因。'
  return [reply('match_chance_quality', '根据比分、射门与预期进球复盘比赛', title + opportunities),
    reply('match_execution', '按控球和射正找复盘重点', title + followUp)]
}

function lineupReplies(lineup: ChatSharedLineup): ApprovedReply[] {
  const formation = FORMATIONS[lineup.formationId]
  const title = `${formation.label} · 首发 ${lineup.starters.length} 人 · 平均 CA ${finite(lineup.avgCa).toFixed(1)} · 战术执行 ${Math.min(100, whole(lineup.familiarityPct))}%。`
  const proficiency = lineup.starters
    .filter(player => typeof player.proficiency === 'number' && Number.isFinite(player.proficiency))
    .sort((a, b) => a.proficiency! - b.proficiency!)
  const weakest = proficiency[0]
  const slot = weakest && formation.slots.find(item => item.id === weakest.slotId)
  const advice = slot && weakest.proficiency! < PLAYABLE_PROFICIENCY
    ? `建议先查${slot.label}：首发熟练度只有 ${whole(weakest.proficiency!)}。到「战术」选中该位置，对比球员熟练度和有效评分，再决定换人或调位。`
    : proficiency.length ? '所分享的熟练度中没有低于可踢标准的位置；平均 CA 不能反映位置适配或比赛发挥。'
      : '分享资料没有提供位置熟练度，无法判断位置适配；平均 CA 不能反映比赛发挥。'
  return [reply('lineup_position_fit', '检查首发熟练度，指出优先补位', title + advice),
    reply('lineup_familiarity', '查看阵容整体与战术执行', title + '调整时先看位置和职责，再看 CA；这一份是首发快照，没有替补和临场数据，不能单凭它判断输赢。')]
}

function tacticsReplies(tactics: ChatSharedTactics): ApprovedReply[] {
  const formation = FORMATIONS[tactics.formationId]
  const risk = lineupMatchup({
    formationId: tactics.formationId,
    tactics: tactics.tactics,
    tacticalInstructions: tactics.instructions,
    customPositions: tactics.customPositions,
    bench: [],
    starters: tactics.slots.map(slot => ({ slotId: slot.slotId, role: slot.roleId, playerId: slot.slotId })),
  })
  const base = `${formation.label} · 战术执行 ${Math.min(100, whole(tactics.familiarityPct))}%。`
  return [reply('tactics_matchup', '按战术快照评估可能的对位风险', base + (risk
    ? `留意 ${risk.formation} ${risk.style}。${risk.reason}${risk.advice}这是对位提示，不是胜负预测。`
    : '当前快照没有命中已定义的对位风险；没有比赛数据，不能判断实际执行效果。'))]
}

function cardReply(card: ChatSharedCard): ApprovedReply {
  const { ca, positions, attrs, skills, route } = assistantCardDetails(card)
  const [best] = positions.sort((a, b) => b.proficiency - a.proficiency)
  const use = best && best.proficiency >= PLAYABLE_PROFICIENCY
    ? `优先考虑放在${POSITION_LABELS[best.position]}（卡面熟练度 ${best.proficiency}），排首发时再看具体站位的细分熟练度。`
    : `卡面没有达到 ${PLAYABLE_PROFICIENCY} 熟练度的位置，不建议单凭 CA 换上首发。`
  const main = attrs.sort((a, b) => b.value - a.value).slice(0, 2).map(({ attr, value }) => `${ATTR_META[attr].label} ${value}`).join('、')
  const tiers = { silver: '银', gold: '金', rainbow: '彩' }
  const skill = skills.find(item => item.effect)
  return reply('card_fit', '点评球员卡的卡面和位置适配',
    `这张球员卡${ca === null ? '的公开数据' : ` CA ${ca}`}。${use}`
    + (main ? `卡面较高的主属性是${main}。` : '')
    + (skill ? `「${skill.name}」（${tiers[skill.tier]}）：${skill.effect}` : '')
    + (route ? `「${route.name}」烙印：${route.effect}。` : ''))
}

/** 模型未能回答时，只对完整匹配的常规点评问题使用服务器生成的回复。 */
export function fallbackCardAnalysis(question: string, card: ChatSharedCard): string | undefined {
  const kind = analysisKind(normalizeFaqQuestion(question))
  return kind === 'any' || kind === 'card' ? cardReply(card).text : undefined
}

export function analysisReplies(question: string, share?: ChatAttachment): readonly ApprovedReply[] | undefined {
  const kind = analysisKind(normalizeFaqQuestion(question))
  if (!kind) return undefined
  if ((kind === 'any' || kind === 'card') && share?.kind === 'card') return [cardReply(share)]
  if (kind === 'card') return [reply('analysis_needs_card', '如何分享球员卡', '请在「库存」选中球员卡，点分享后把卡片和问题一起发给我。')]
  if ((kind === 'any' || kind === 'match') && share?.kind === 'match') return matchReplies(share)
  if ((kind === 'any' || kind === 'lineup') && share?.kind === 'lineup') return lineupReplies(share)
  if ((kind === 'any' || kind === 'tactics') && share?.kind === 'tactics') return tacticsReplies(share)
  return [reply('analysis_needs_share', '如何提供分析所需的公开分享卡片', '请先在聊天里选「战报」「首发」或「战术」，把对应卡片和问题一起发给我。我只看你主动公开分享的那张卡片。')]
}
