import { FREE_MARKET_REFRESH_LABEL, KICKOFF_UTC_HOURS } from '../src/game/calendar.ts'
import { APP_VERSION } from '../src/game/changelog.ts'
import { DAILY_BEST_XI_PUBLISH_LABEL } from '../src/game/daily-best-xi.ts'
import { SEASON_CUP_NAMES, type SeasonCupId } from '../src/game/season-cups.ts'
import { normalizeFaqQuestion } from './chat-assistant-faq.ts'
import { publicGameplayKnowledge } from './chat-assistant-knowledge.ts'
import { assistantContextText, clubLinkMarker } from './chat-assistant-links.ts'

type PublicPlayerCA = { name: string; clubName: string; clubId?: string; ca: number }
type ChampionCupId = Exclude<SeasonCupId, 'promotion' | 'd1-promotion'>
type PublicCupChampion = { seasonIndex: number; clubName?: string; clubId?: string }
const DISPLAY_LEADERS = 3

export function highestPublicCA(players: Iterable<PublicPlayerCA>) {
  let ca = -Infinity
  let count = 0
  let leaders: PublicPlayerCA[] = []
  for (const player of players) {
    if (!Number.isFinite(player.ca)) continue
    const displayedCA = Math.round(player.ca)
    if (displayedCA > ca) {
      ca = displayedCA
      leaders = []
      count = 0
    }
    if (displayedCA !== ca) continue
    count++
    if (leaders.length < DISPLAY_LEADERS) leaders.push(player)
  }
  return { ca, count, leaders }
}

/** Narrow read-only sources. Never give the assistant an account, session, world object or operator config. */
export type PublicChatSources = {
  onlinePlayers: () => number
  seasonIndex: () => number
  strongestPlayers: () => ReturnType<typeof highestPublicCA>
  cupChampions: (cupId: ChampionCupId) => readonly PublicCupChampion[]
  nextLeagueAt: (after: number) => number | undefined
  announcedRestartAt: () => number | undefined
  registrationMode: 'open' | 'invite' | 'closed'
}

const ONLINE_QUESTION = /^(?:现在|当前|目前)?(?:全服)?(?:有)?(?:(?:多少|几)(?:个|名)?(?:人|玩家)在线|在线人数(?:(?:是|有)?多少(?:人)?)?|在线(?:有)?(?:多少|几)(?:个|名)?(?:人|玩家)|在线玩家(?:有)?多少(?:人)?)$/u
const STRONGEST = /^(?:现在|当前|目前)?(?:的)?(?:全服|联赛)?(?:的)?(?:(?:最强(?:的)?球员|CA(?:最高|(?:排名)?第一)(?:的)?(?:球员)?)(?:是)?(?:谁|(?:哪位|哪个|哪名)(?:球员)?)?|(?:谁|哪个球员|哪位球员)(?:是)?(?:最强(?:球员)?|CA最高|CA(?:排名)?第一)|球员CA(?:排名)?第一(?:是(?:谁|哪位)?)?)(?:呢|呀|啊)?$/iu

const CHAMPION_CUPS = ['community', 'league', 'champions', 'cross', 'legend'] as const satisfies readonly ChampionCupId[]
const CUP_BY_NAME = new Map<string, ChampionCupId>(CHAMPION_CUPS.map(id => [SEASON_CUP_NAMES[id], id]))
CUP_BY_NAME.set('跨级杯', 'cross') // 旧称，回复统一使用游戏展示名。
const CUP_NAME = [...CUP_BY_NAME.keys()].join('|')
const CUP_EDITION = '上届|上赛季|最近一届|最近|本届|本赛季|当前|现在|历届|第[1-9][0-9]{0,3}赛季|S[1-9][0-9]{0,3}(?![0-9])'
const CUP_CHAMPION = new RegExp(`^(?:(${CUP_EDITION})?(?:的)?(${CUP_NAME})|(${CUP_NAME})(${CUP_EDITION}))(?:的)?冠军(?:是)?(?:谁|哪(?:支球队|支队|个队|队))?(?:呢|呀|啊)?$`, 'iu')

function cupChampionAnswer(q: string, sources: PublicChatSources): string | undefined {
  const match = CUP_CHAMPION.exec(q)
  if (!match) return undefined
  const cupId = CUP_BY_NAME.get(match[2] ?? match[3])!
  const cupName = SEASON_CUP_NAMES[cupId]
  const edition = match[1] ?? match[4]
  const current = sources.seasonIndex()
  const history = sources.cupChampions(cupId).filter(entry => entry.seasonIndex <= current)
    .sort((a, b) => b.seasonIndex - a.seasonIndex)
  if (edition === '历届') {
    if (!history.length) return `暂未查到已公布的${cupName}冠军记录。`
    const names = history.slice(0, 5).map(entry => `S${entry.seasonIndex} ${entry.clubName ?? '队名缺失'}`).join('；')
    return `${cupName}${history.length > 5 ? '最近 5 届' : '历届'}冠军：${names}。可在「杯赛 → 历届冠军」查看更多。`
  }
  const specified = /^(?:S(\d+)|第(\d+)赛季)$/iu.exec(edition ?? '')
  const season = specified ? Number(specified[1] ?? specified[2])
    : edition === '上赛季' ? current - 1
      : edition && ['本届', '本赛季', '当前', '现在'].includes(edition) ? current : undefined
  if (season !== undefined && season > current) return `第 ${season} 赛季尚未开始，没有已公布的冠军记录。`
  const entry = season !== undefined ? history.find(item => item.seasonIndex === season)
    : edition === '上届' ? history.find(item => item.seasonIndex < current) : history[0]
  if (!entry) {
    const label = season !== undefined && season > 0 ? `第 ${season} 赛季的` : edition === '上届' ? '上届' : ''
    return `暂未查到${label}${cupName}已公布的冠军记录。`
  }
  return entry.clubName
    ? `第 ${entry.seasonIndex} 赛季${cupName}冠军是${entry.clubName}。${entry.clubId ? clubLinkMarker(entry.clubId, `${entry.clubName}名单`) : ''}`
    : `第 ${entry.seasonIndex} 赛季${cupName}已有冠军记录，但公开档案中没有保留球队名称。`
}

// For natural phrasing that doesn't match an exact lookup, provide only relevant public facts.
// This is context selection, not a whitelist: unrecognized phrasing still gets drafted and reviewed.
export function publicChatContext(question: string, now: number, sources?: PublicChatSources): string[] {
  const q = normalizeFaqQuestion(question)
  const lookups: string[] = []
  if (/在线(?:人数|几人|玩家)|多少人在线|多少玩家在线/u.test(q)) lookups.push('当前在线人数')
  if (/版本|更新公告/u.test(q)) lookups.push('当前版本')
  if (/赛程|开球|开赛|赛季/u.test(q)) lookups.push('现在第几赛季', '联赛开赛时间', '下一轮联赛几点开球')
  if (/自由(?:市场|球员).{0,6}刷新|刷新.{0,6}自由(?:市场|球员)/u.test(q)) lookups.push('自由市场几点刷新')
  if (/维护|重启/u.test(q)) lookups.push('什么时候重启')
  if (/注册/u.test(q)) lookups.push('注册状态')
  if (/最强(?:的)?球员|球员.{0,6}CA.{0,4}(?:最高|第一)|CA.{0,4}(?:最高|第一)/iu.test(q)) lookups.push('当前最强球员')
  if (/冠军|夺冠|夺得/u.test(q)) {
    for (const name of CUP_BY_NAME.keys()) {
      if (!q.includes(name)) continue
      const edition = new RegExp(CUP_EDITION, 'iu').exec(q)?.[0]
      lookups.push(`${edition ?? '最近一届'}${name}冠军`)
    }
  }
  const liveFacts = [...new Set(lookups.flatMap(lookup => publicChatAnswer(lookup, now, sources) ?? []))].map(assistantContextText)
  const knowledgeFacts = publicGameplayKnowledge(question, sources?.seasonIndex() ?? 1)
  return [...new Set([...liveFacts, ...knowledgeFacts])]
}

const KICKOFF_SCHEDULE = KICKOFF_UTC_HOURS.map(hour => (hour + 8) % 24).sort((a, b) => a - b)
  .map(hour => `${String(hour).padStart(2, '0')}:00`).join('、')
const beijing = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

/** Only whole supported questions are accepted, including when a model is not configured. */
export function publicChatAnswer(question: string, now: number, sources?: PublicChatSources): string | undefined {
  const q = normalizeFaqQuestion(question)
  if (/^(?:现在|当前|目前)?(?:游戏|服务器)?(?:版本|版本号)(?:是什么|是多少|是哪个|是几|多少|在哪看)?$/u.test(q) || /^(?:现在是|当前是|目前是)(?:什么|哪个)版本$/u.test(q)) {
    return `当前游戏版本是 ${APP_VERSION}，点页面顶栏的版本号可查看更新说明。`
  }
  if (/^(?:(?:版本|游戏)?更新说明|更新公告)(?:在哪里|在哪看|在哪里看|怎么查|怎么看)?$/u.test(q) || /^(?:这次|本次|最近)更新了什么$/u.test(q)) {
    return `请点页面顶栏的版本号 ${APP_VERSION}，打开「更新说明」查看本次已公布的改动。`
  }
  if (/^(?:(?:现在|当前|目前)?(?:的)?服务器(?:时间|几点)(?:是?多少|是几点)?|服务器现在几点)$/u.test(q)) {
    return `当前服务器时间：${beijing.format(now)}（北京时间）。`
  }
  if (/^(?:联赛(?:每天)?(?:几点(?:踢|开赛|开球)?|开赛时间|几点一轮|什么时候开赛)|每天(?:几点|什么时候)(?:开赛|踢联赛))$/u.test(q)) {
    return `常规联赛的固定开球时段是北京时间 ${KICKOFF_SCHEDULE}。常规杯赛优先在 12:00 / 20:00 加赛；升级杯与双区精英升级附加赛在第 38 轮开球后第 8 小时起于赛后 16 小时休整期内开赛，具体时刻请以「杯赛」或「赛季」页的实际赛程为准。`
  }
  if (/^(?:(?:每天|每日)?自由(?:市场|球员)(?:每天|每日)?(?:几点|什么时候|何时)(?:刷新|更新|换新)|自由(?:市场|球员)(?:的)?刷新时间(?:是(?:几点|多少|什么时候))?)$/u.test(q)) {
    return `自由市场每天北京时间 ${FREE_MARKET_REFRESH_LABEL} 刷新名单（正在竞拍或球探保护期内的球员会暂留）。`
  }
  if (/^(?:(?:每天|每日)?(?:每日)?最佳阵容(?:每天|每日)?(?:是)?(?:几点|什么时候|何时|22[.点:]30吗?)(?:公布|更新|刷新|出炉|结算)?|(?:每日)?最佳阵容(?:的)?(?:公布|更新|刷新|结算)时间(?:是(?:几点|多少|什么时候))?)$/u.test(q)) {
    return `每日最佳阵容每天北京时间 ${DAILY_BEST_XI_PUBLISH_LABEL} 统一公布，按冠军联赛、精英联赛和先锋联赛分别评选当日 11 人最佳阵容。`
  }
  if (!sources) return undefined
  const cupChampion = cupChampionAnswer(q, sources)
  if (cupChampion !== undefined) return cupChampion
  if (STRONGEST.test(q)) {
    const { ca, count, leaders } = sources.strongestPlayers()
    if (!count) return '目前没有可比较的公开联赛球员名单。'
    const names = leaders.map(player => `${player.name}（${player.clubName}）`).join('、')
    const rank = count === 1 ? '排名第一'
      : count > leaders.length ? `等 ${count} 人并列第一` : '并列第一'
    const links = [...new Map(leaders.filter(player => player.clubId).map(player => [player.clubId!, clubLinkMarker(player.clubId!, `${player.clubName}名单`)])).values()].join('')
    return `按全服联赛球队名单的当前装备 CA：${names}${rank}，CA ${ca}。${links}不含自由球员和挑战赛对手。`
  }
  if (ONLINE_QUESTION.test(q)) {
    return `目前有 ${sources.onlinePlayers()} 名玩家在线（按保持游戏连接的账号去重）。`
  }
  if (/^(?:现在|当前|目前)(?:是)?(?:第)?(?:几|多少)(?:个)?赛季$/u.test(q) || /^(?:当前|现在|目前)?赛季(?:号|编号|是第几赛季)?$/u.test(q)) {
    return `全服当前是第 ${sources.seasonIndex()} 赛季，联赛进度可在「赛季」页查看。`
  }
  if (/^(?:下一(?:轮|场)(?:联赛|比赛)|下(?:场|轮)联赛)(?:什么时间|什么时候|几点|何时)(?:开赛|开球)?$/u.test(q)) {
    const next = sources.nextLeagueAt(now)
    return next === undefined ? '当前没有已公布的后续联赛开球时间。杯赛或下赛季赛程请以游戏内赛季页为准。'
      : `已公布的下一轮联赛将在 ${beijing.format(next)} 开球（北京时间）。杯赛请另看杯赛赛程。`
  }
  if (/^(?:现在|目前|当前)?(?:(?:有)?(?:维护|重启)(?:公告|通知)?(?:吗)?|何时(?:维护|重启)|什么时候(?:维护|重启)|(?:下次)?(?:维护|重启)(?:几点|时间|什么时候))$/u.test(q)) {
    const at = sources.announcedRestartAt()
    return at === undefined ? '目前没有已公布的重启通知；有安排时，请以游戏顶栏的维护提示为准。'
      : `已公布的重启时间：${beijing.format(at)}（北京时间）。如有变动，以游戏顶栏的维护提示为准。`
  }
  if (/^(?:现在|目前|当前)?(?:(?:可以|还能|能不能|能)注册(?:新账号|账号)?(?:吗)?|注册(?:开放|关闭)(?:了吗)?|注册(?:状态|方式))$/u.test(q)) {
    return sources.registrationMode === 'open' ? '目前开放新账号注册，可以从游戏登录页进入注册。'
      : sources.registrationMode === 'invite' ? '目前是邀请注册，需要官方发放的邀请码。'
        : '目前暂停新账号注册，已有账号仍可登录。'
  }
  return undefined
}
