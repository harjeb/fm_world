import { KICKOFF_UTC_HOURS } from '../src/game/calendar.ts'
import { APP_VERSION } from '../src/game/changelog.ts'
import { normalizeFaqQuestion } from './chat-assistant-faq.ts'

type PublicPlayerCA = { name: string; clubName: string; ca: number }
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
  nextLeagueAt: (after: number) => number | undefined
  announcedRestartAt: () => number | undefined
  registrationMode: 'open' | 'invite' | 'closed'
}

const ONLINE_QUESTION = /^(?:现在|当前|目前)?(?:全服)?(?:有)?(?:(?:多少|几)(?:个|名)?(?:人|玩家)在线|在线人数(?:(?:是|有)?多少(?:人)?)?|在线(?:有)?(?:多少|几)(?:个|名)?(?:人|玩家)|在线玩家(?:有)?多少(?:人)?)$/u
const STRONGEST = /^(?:现在|当前|目前)?(?:的)?(?:全服|联赛)?(?:的)?(?:(?:最强(?:的)?球员|CA(?:最高|(?:排名)?第一)(?:的)?(?:球员)?)(?:是)?(?:谁|(?:哪位|哪个|哪名)(?:球员)?)?|(?:谁|哪个球员|哪位球员)(?:是)?(?:最强(?:球员)?|CA最高|CA(?:排名)?第一)|球员CA(?:排名)?第一(?:是(?:谁|哪位)?)?)(?:呢|呀|啊)?$/iu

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
    return `常规联赛的固定开球时段是北京时间 ${KICKOFF_SCHEDULE}。休整期和杯赛请以赛季页的实际赛程为准。`
  }
  if (!sources) return undefined
  if (STRONGEST.test(q)) {
    const { ca, count, leaders } = sources.strongestPlayers()
    if (!count) return '目前没有可比较的公开联赛球员名单。'
    const names = leaders.map(player => `${player.name}（${player.clubName}）`).join('、')
    const rank = count === 1 ? '排名第一'
      : count > leaders.length ? `等 ${count} 人并列第一` : '并列第一'
    return `按全服联赛球队名单的当前装备 CA：${names}${rank}，CA ${ca}。不含自由球员和挑战赛对手。`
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
