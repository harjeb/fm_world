/**
 * 新赛季图文新功能介绍配置与已读记录。
 *
 * - 仅在玩家实际进入对应赛季（`game.season.index === intro.seasonIndex`）时触发，
 *   不会提前向低赛季玩家剧透后续赛季玩法；
 * - 进入新赛季并刷新（或完成跨季结算）后自动弹出一次，关闭后按账号/存档维度记入 localStorage，
 *   同一赛季不再重复打扰；玩家也可随时从顶栏快捷按钮重新打开查阅。
 */

import type { GameState } from './types.ts'

export type SeasonIntroIcon =
  | 'badge'
  | 'tactics'
  | 'star'
  | 'weather'
  | 'swap'
  | 'coin'
  | 'clock'
  | 'flag'
  | 'lineup'
  | 'club'
  | 'check'
  | 'info'
  | 'lock'
  | 'analytics'
  | 'stadium'
  | 'bag'

export type SeasonIntroScreen = 'events' | 'lineup' | 'club' | 'transfer' | 'shop' | 'academy' | 'season'
export type SeasonIntroClubTab = 'board' | 'ffp' | 'facilities' | 'contracts' | 'hall-of-fame'
export type SeasonIntroTransferTab = 'sell' | 'radar' | 'free' | 'offers' | 'ledger'

export type SeasonIntroHighlight = {
  icon: SeasonIntroIcon
  label: string
  detail: string
}

export type SeasonIntroCta = {
  label: string
  screen: SeasonIntroScreen
  clubTab?: SeasonIntroClubTab
  transferTab?: SeasonIntroTransferTab
}

export type SeasonIntroSlide = {
  id: string
  badge: string
  badgeTone?: 'good' | 'gold' | 'warn'
  shortTitle: string
  title: string
  subtitle: string
  summary: string
  /** 相对于 public/ 的静态资源路径，渲染时经 assetUrl() 解析。 */
  image: string
  imagePos?: string
  accent: string
  icon: SeasonIntroIcon
  chips: readonly string[]
  highlights: readonly SeasonIntroHighlight[]
  cta?: SeasonIntroCta
}

export type SeasonIntro = {
  seasonIndex: number
  kicker: string
  headline: string
  tagline: string
  topbarLabel: string
  startButtonLabel: string
  slides: readonly SeasonIntroSlide[]
}

export const SEASON_INTRO_STORAGE_KEY = 'fm-world-season-intro-seen'

export const SEASON_INTROS: Readonly<Record<number, SeasonIntro>> = {
  6: {
    seasonIndex: 6,
    kicker: 'SEASON 6 · 新赛季开启',
    headline: '第 6 赛季 · 传奇与传承',
    tagline: '读懂对手，见证球员的最后一战，争夺赛季荣誉。',
    topbarLabel: 'S6 新玩法',
    startButtonLabel: '开启第 6 赛季',
    slides: [
      {
        id: 'opponent-report', badge: '赛前准备', shortTitle: '球探报告', title: '下一场，怎么踢？',
        subtitle: '从近期表现识别对手的进攻核心',
        summary: '在首页下一轮预告或赛季页展开对手球探报告，结合气温、风向和场地调整战术。',
        image: 'assets/banners/banner-home-matchday.webp', accent: '#36cbb9', icon: 'analytics',
        chips: ['近期战绩', '重点盯防', '体能预估'],
        highlights: [
          { icon: 'club', label: '教练性格', detail: '遇到超级 AI 时，悬停球队旁的机器人徽章，了解其打法和引援偏好。' },
          { icon: 'tactics', label: '寻找威胁', detail: '查看对手常用阵型，从进球和助攻找到需要盯防的球员。' },
          { icon: 'weather', label: '应对天气', detail: '根据赛前预报决定是否轮换、何时换人。' },
        ],
        cta: { label: '查看赛前报告', screen: 'season' },
      },
      {
        id: 'player-career', badge: '俱乐部故事', shortTitle: '职业生涯', title: '从初次登场到告别战',
        subtitle: '回顾老将的最后一战，见证传奇号码的传承',
        summary: '在本队球员详情切换到职业生涯，回顾各季正式赛表现。赛季末，名人堂会留下退役档案。',
        image: 'assets/banners/banner-youth.webp', accent: '#6ed299', icon: 'club',
        chips: ['生涯履历', '告别战', '球衣传承'],
        highlights: [
          { icon: 'stadium', label: '主场谢幕', detail: '安排即将退役的球员参加最后一个联赛主场。' },
          { icon: 'badge', label: '球衣传承', detail: '解封传奇号码后，为新一代球员分配号码。' },
          { icon: 'star', label: '退役档案', detail: '回顾退役球员在本队的出场、进球与荣誉。' },
        ],
        cta: { label: '前往名人堂', screen: 'club', clubTab: 'hall-of-fame' },
      },
      {
        id: 'season-honours', badge: '联赛评选', badgeTone: 'gold', shortTitle: '赛季荣誉', title: '谁将捧起金球？',
        subtitle: '赛季页追踪各项荣誉的候选人',
        summary: '每轮联赛结束后更新候选名单，常规赛结束后公布最终结果。个人奖项也会出现在球员生涯中。',
        image: 'assets/banners/banner-achievements.webp', accent: '#efbd5a', icon: 'star',
        chips: ['金球奖', '最佳新人', '最佳阵容'],
        highlights: [
          { icon: 'star', label: '个人荣誉', detail: '关注射手、助攻手、门将和年轻新星。' },
          { icon: 'lineup', label: '最佳阵容', detail: '查看各位置表现出色的球员。' },
          { icon: 'flag', label: '历届名单', detail: '在赛季页回顾过往赛季的获奖者。' },
        ],
        cta: { label: '查看荣誉榜', screen: 'season' },
      },
    ],
  },
  5: {
    seasonIndex: 5,
    kicker: 'SEASON 5 · 新赛季开启',
    headline: '第 5 赛季全新内容上线',
    tagline: '经典国家队杯、定位球战术板、球员风格烙印、四季比赛环境与 FM 深度转会体系正式启幕',
    topbarLabel: 'S5 新玩法',
    startButtonLabel: '开启第 5 赛季',
    slides: [
      {
        id: 'classic-cup',
        badge: 'S5 赛季活动',
        badgeTone: 'gold',
        shortTitle: '02 经典杯',
        title: '02 经典国家队杯正式开赛',
        subtitle: '重返 2002 黄金一代，国家队独立赛程争夺限定荣誉',
        summary: '执掌经典国家队征战小组赛与淘汰赛，每日 12:00 锁定阵容自动开球。活动赛程与主俱乐部完全隔离，零体能与伤停消耗，冲击赛事专属奖励与限定彩书《同袍之志》。',
        image: 'assets/banners/banner-season-cups.webp',
        imagePos: '72% 45%',
        accent: '#f5b841',
        icon: 'badge',
        chips: ['小组赛 + 淘汰赛', '每日 12:00 锁阵开球', '独立体能零消耗'],
        highlights: [
          {
            icon: 'flag',
            label: '经典国家队阵营',
            detail: '直接使用固定经典国家队名单排兵布阵，专注纯粹战术博弈。',
          },
          {
            icon: 'clock',
            label: '独立赛程零负担',
            detail: '不消耗俱乐部主力体能，不产生联赛伤病与停赛，轻松参赛。',
          },
          {
            icon: 'star',
            label: '赛事限定荣誉奖励',
            detail: '按名次领取丰厚赛事奖励，冠军更可斩获限定彩书《同袍之志》。',
          },
        ],
        cta: { label: '前往 02 经典国家队杯', screen: 'events' },
      },
      {
        id: 'set-pieces',
        badge: '战术升级',
        badgeTone: 'good',
        shortTitle: '定位球战术',
        title: '全新定位球独立战术板上线',
        subtitle: '角球、各区域任意球与点球多方案编排，球场预览同步实战',
        summary: '战术页新增「定位球」独立子页，可按角球、边路/深位/射门范围任意球与点球分别管理多套左右侧攻防方案，配置职责分组、主罚顺位与逐人指令，右侧球场预览与 2D 实况站位实时同步。',
        image: 'assets/facilities/facility-tactics.webp',
        imagePos: '58% 45%',
        accent: '#38d39f',
        icon: 'tactics',
        chips: ['独立定位球子页', '职责分组 & 逐人指令', '球场预览同步实战'],
        highlights: [
          {
            icon: 'tactics',
            label: '多场景独立方案管理',
            detail: '按角球与不同区域任意球分别保存左右侧攻防方案，支持复制、镜像与一键切换。',
          },
          {
            icon: 'lineup',
            label: '职责分组与逐人指令',
            detail: '自由编排空中威胁、禁区杀器、机会创造者与反击留守分工，支持条件留守备用指令。',
          },
          {
            icon: 'check',
            label: '球场预览直连实况引擎',
            detail: '右侧球场直观预览跑位与主罚点，联赛、杯赛与友谊赛共享同一套实战部署。',
          },
        ],
        cta: { label: '前往配置定位球战术', screen: 'lineup' },
      },
      {
        id: 'style-imprints',
        badge: '球员个性',
        badgeTone: 'gold',
        shortTitle: '风格烙印',
        title: '21 种球员风格烙印觉醒',
        subtitle: '上场沉淀专属球风，让球星在场上踢出鲜明个人烙印',
        summary: 'S5 起每位球员在正式赛与外租实战中均可积累风格烙印经验，解锁并在 21 种位置专属球风间自由切换——从边路爆点、中场节拍器到清道夫门将，赋予球队真正的战术辨识度。',
        image: 'assets/banners/banner-challenge-legend.webp',
        imagePos: '65% 45%',
        accent: '#c084fc',
        icon: 'star',
        chips: ['21 种专属球风', '实战积累经验解锁', '赛场独特决策倾向'],
        highlights: [
          {
            icon: 'star',
            label: '全位置 21 种烙印',
            detail: '覆盖锋线、中场、后卫与门将，每名球员皆可匹配最契合的打法。',
          },
          {
            icon: 'analytics',
            label: '真实驱动比赛决策',
            detail: '影响跑位选择、传带倾向与防守动作，不再只是纯纸面数值。',
          },
          {
            icon: 'swap',
            label: '外租练级同步涨经验',
            detail: '把潜力新星外租出去稳定出场，归队时同样能带回成长后的烙印。',
          },
        ],
        cta: { label: '前往阵容查看烙印', screen: 'lineup' },
      },
      {
        id: 'weather-facility',
        badge: '赛场环境',
        badgeTone: 'good',
        shortTitle: '天气与基地',
        title: '四季比赛日天气 & 全天候训练基地',
        subtitle: '晴雨风雪真实落地，新建全天候穹顶守卫主场优势',
        summary: 'S5 正式联赛与杯赛全面启用四季天气、风向风力与草皮状态，直接影响长传落点、球速与体能消耗。俱乐部同步开放「全天候训练基地」设施，并在商店上架 S5 伤病防护技能书。',
        image: 'assets/facilities/facility-weather.webp',
        imagePos: '50% 50%',
        accent: '#5cc8ff',
        icon: 'weather',
        chips: ['四季天气与风力', '新设施：全天候基地', 'S5 伤病防护技能书'],
        highlights: [
          {
            icon: 'weather',
            label: '赛前预告 · 提前变阵',
            detail: '赛程与开球界面提前显示比赛日天气与场地，助你因地制宜调整打法。',
          },
          {
            icon: 'stadium',
            label: '全天候训练基地',
            detail: '升级新设施可在主场比赛中显著减弱雨雪、大风与恶劣草皮的负面干扰。',
          },
          {
            icon: 'bag',
            label: '商店新上伤病防护书',
            detail: 'S5 赛季商店新增多本伤病缓解辅助技能书，护航高强度双线赛程。',
          },
        ],
        cta: { label: '前往俱乐部建设设施', screen: 'club', clubTab: 'facilities' },
      },
      {
        id: 'fm-transfer',
        badge: '转会重构',
        badgeTone: 'good',
        shortTitle: 'FM 转会中心',
        title: 'FM 深度转会中心全面革新',
        subtitle: '两阶段结构化确定性谈判，买人、卖人与租借全链路升级',
        summary: '告别纯碰运气式报价：全新 FM 转会谈判支持「现金首付 + 最多 2 季分期 + 二次利润分成 + 球员互换」，达成俱乐部与个人条款即 100% 签字成交，并带来违约金直通、博斯曼免签与双向租借。',
        image: 'assets/banners/banner-transfer.webp',
        imagePos: '68% 48%',
        accent: '#62aef5',
        icon: 'swap',
        chips: ['两阶段确定性谈判', '违约金 & R20 博斯曼', '双向租借 & 主动推销'],
        highlights: [
          {
            icon: 'swap',
            label: '结构化报价 & 球员互换',
            detail: '先探价再谈判，灵活组合首付、分期、分成与互换筹码，满意即 100% 落笔。',
          },
          {
            icon: 'clock',
            label: '违约金直通 & 博斯曼预签',
            detail: '直接砸解约金跳过俱乐部谈判；第 20 轮起可 0 转会费预签合同到期球星。',
          },
          {
            icon: 'club',
            label: '主动推销 & 办公室面谈',
            detail: '向全服俱乐部推荐闲置球员引爆竞价；高价拒售先开办公室对话，续约即可零处罚留人。',
          },
        ],
        cta: { label: '前往 FM 转会雷达', screen: 'transfer', transferTab: 'radar' },
      },
      {
        id: 'ffp-salary-cap',
        badge: '财政公平',
        badgeTone: 'warn',
        shortTitle: 'FFP 薪资帽',
        title: '全级别联赛 FFP 薪资帽启航',
        subtitle: '冠联 75 万 / 精英 35 万 / 先锋 20 万，全面取代旧董事会硬工资帽',
        summary: 'S5 起全级别联赛（冠军 75 万、精英 35 万、先锋 20 万）统一归口 FFP 薪资帽与阶梯奢侈税，取消旧董事会硬工资帽拦截。本队青训与 U20（20 岁及以下）免占 25 人成年注册名额，开季前 6 轮可自由调整注册，搭配一键压帽配卡与青训忠臣 50% 减免，轻松平衡战力与财政。',
        image: 'assets/facilities/facility-sponsor.webp',
        imagePos: '50% 45%',
        accent: '#fbbf24',
        icon: 'coin',
        chips: ['冠联 75 万 / 精英 35 万 / 先锋 20 万', '本队青训免额 + 忠臣 5 折', '前 4 轮免税缓冲'],
        highlights: [
          {
            icon: 'coin',
            label: 'S5 前 4 轮免税',
            detail: '全级别取消董事会硬帽。前 4 轮不扣成、不扣分，第 5–10 轮税和扣成减半，第 11 轮起按常规规则结算（仅冠联设扣分与四档禁令）。',
          },
          {
            icon: 'check',
            label: '智能压帽 & 25 人成年注册',
            detail: '21 岁及以上非青训限注册 25 人（开季第 1–6 轮与第 19–24 轮冬窗自由调整，窗口结束后锁定），本队青训与 U20（20 岁及以下）不占名额并照算 FFP 计帽。',
          },
          {
            icon: 'lock',
            label: '青训红利 & 防破产兜底',
            detail: '本队培养的青训忠臣前 4 名享 50% 计帽减免，外租归队保留；极端超帽支持和解重置。',
          },
        ],
        cta: { label: '查看 FFP 财政面板', screen: 'club', clubTab: 'ffp' },
      },
    ],
  },
}

/** 按赛季号取新赛季图文介绍配置；未配置该赛季时返回 null。 */
export function seasonIntroForSeason(seasonIndex: number): SeasonIntro | null {
  return SEASON_INTROS[seasonIndex] ?? null
}

/**
 * 仅在当前存档实际进入对应赛季时返回该赛季的图文介绍，
 * 避免 S1–S4 玩家提前看到尚未到达的新赛季剧透。
 */
export function seasonIntroForGame(game: Pick<GameState, 'season' | 'world'>): SeasonIntro | null {
  const activeSeason = game.season?.index ?? 1
  if (game.world?.seasonIndex !== undefined && game.world.seasonIndex !== activeSeason) {
    return null
  }
  return seasonIntroForSeason(activeSeason)
}

export function seasonIntroSeenKey(seasonIndex: number, scope = 'default'): string {
  return `${scope}:s${seasonIndex}`
}

function readSeenSet(): Set<string> {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(SEASON_INTRO_STORAGE_KEY) : null
    if (!raw) return new Set()
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((item): item is string => typeof item === 'string'))
    }
    return new Set()
  } catch {
    return new Set()
  }
}

export function hasSeenSeasonIntro(seasonIndex: number, scope = 'default'): boolean {
  try {
    if (typeof localStorage === 'undefined') return true
    return readSeenSet().has(seasonIntroSeenKey(seasonIndex, scope))
  } catch {
    return true
  }
}

export function markSeasonIntroSeen(seasonIndex: number, scope = 'default'): void {
  try {
    if (typeof localStorage === 'undefined') return
    const next = readSeenSet()
    next.add(seasonIntroSeenKey(seasonIndex, scope))
    localStorage.setItem(SEASON_INTRO_STORAGE_KEY, JSON.stringify([...next]))
  } catch {
    // 隐私模式或无存储环境静默忽略
  }
}
