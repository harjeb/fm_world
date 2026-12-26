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
  | 'coach'
  | 'search'
  | 'training'
  | 'world'

export type SeasonIntroScreen = 'events' | 'lineup' | 'club' | 'transfer' | 'shop' | 'academy' | 'season' | 'challenge' | 'youth'
export type SeasonIntroClubTab = 'board' | 'ffp' | 'facilities' | 'staff' | 'contracts' | 'hall-of-fame'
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
  7: {
    seasonIndex: 7,
    kicker: 'SEASON 7 · 新赛季开启',
    headline: '第 7 赛季 · 赛事预测、幕后团队与新星觉醒',
    tagline: '每日双期竞猜全服焦点战，组建四大幕后教练组、外派全球青训球探网，并在德比战、赞助悬赏与财团风云中发掘能够突破成长上限的潜力新星。',
    topbarLabel: 'S7 新玩法',
    startButtonLabel: '开启第 7 赛季',
    slides: [
      {
        id: 'match-prediction',
        badge: 'S7 赛季活动',
        badgeTone: 'gold',
        shortTitle: '每日赛事预测',
        title: '每日双期「赛事预测」开启，看球也能赢点券与称号',
        subtitle: '白昼 14:00 与夜场 22:00 纯 AI 焦点战，胜平负与进球区间双维竞猜',
        summary: '每天自动从三级联赛各精选一场势均力敌的纯 AI 对阵，开球前 30 分钟封盘（13:30 / 21:30）。无论零成本免费档还是金币加注档，猜中都能领奖，单期全中更可触发大满贯奖励。',
        image: 'assets/banners/banner-season-cups.webp',
        imagePos: '68% 45%',
        accent: '#f5b841',
        icon: 'star',
        chips: ['每日 2 期 · 6 场焦点战', '免费档 & 金币档', '全服神预测榜'],
        highlights: [
          { icon: 'clock', label: '两档固定节奏', detail: '白昼档 14:00（13:30 封盘）与夜场档 22:00（21:30 封盘），封盘前随时可改单。' },
          { icon: 'coin', label: '免费参与无负担', detail: '免费档同样赢取金币与商店点券，不触发 FFP 收入预扣；余额充裕且无欠款时还可选轻注或重注。' },
          { icon: 'badge', label: '三场全中与完美 6/6', detail: '单期三场全中享大满贯加奖，六项全中额外得青训招募刷新券并解锁称号「绿茵预言家」。' },
        ],
        cta: { label: '前往每日赛事预测', screen: 'events' },
      },
      {
        id: 'club-staff',
        badge: '幕后团队',
        badgeTone: 'gold',
        shortTitle: '俱乐部教练组',
        title: '组建四大幕后教练组，强化客场、球探、医疗与谈判',
        subtitle: '每季刷新教练人才市场，使用俱乐部现金签约且不占 FFP 薪资帽',
        summary: '在「俱乐部 → 教练组」招募首席助教、球探总监、体能与医疗主管和谈判总监，为球队提供稳定的非属性策略加成，合约到期可续约或调整人选。',
        image: 'assets/s7/staff-assistant_coach.webp',
        imagePos: '50% 35%',
        accent: '#78d7af',
        icon: 'coach',
        chips: ['四大幕后席位', '不占 FFP 薪资帽', '每季刷新市场'],
        highlights: [
          { icon: 'tactics', label: '首席助教 & 医疗主管', detail: '首席助教提升客场临场抗压并深化赛后诊断；医疗主管加速轻伤恢复并降低伤病风险。' },
          { icon: 'search', label: '球探总监 & 谈判总监', detail: '球探总监缩短考察耗时并提高情报精度；谈判总监助你压低买人要价、抬高卖人溢价。' },
          { icon: 'coin', label: '清晰年薪与续约', detail: '签约费与年薪均走俱乐部自有现金，不计入球员薪资帽；多季合同按赛季自动结算年薪。' },
        ],
        cta: { label: '前往俱乐部教练组', screen: 'club', clubTab: 'staff' },
      },
      {
        id: 'youth-regions',
        badge: '青训策略',
        badgeTone: 'good',
        shortTitle: '全球青训球探网',
        title: '全球地区青训球探网，定向寻觅心仪流派新苗',
        subtitle: '每 23 小时推荐 4 名新苗，看上限、做调查、选 1 人签入',
        summary: '在「青训」页选择派驻地区和重点位置。球探会推荐一名指定位置球员和三名当地新苗。初报列出潜力星级范围、强弱项和部分属性的预估上限。每份报告可免费签入一人，不占每周招募名额。',
        image: 'assets/s7/region-south_america.webp',
        imagePos: '50% 40%',
        accent: '#4fd08a',
        icon: 'world',
        chips: ['每 23 小时一份', '4 选 1 免费签入', '36 小时详细调查'],
        highlights: [
          { icon: 'world', label: '按建队思路选区', detail: '缺边锋与前腰去南美或非洲，缺中场节拍器去西欧，补高空防线去北欧东欧，找未来门神去门将摇篮。' },
          { icon: 'training', label: '追踪心仪球员', detail: '首份报告也需 23 小时。可选一人再调查 36 小时，确认潜力星级并查看主属性与隐藏属性的上限范围。换期保留调查对象，离线照常计时。' },
          { icon: 'coin', label: '每季一次免费切换', detail: '切换地区不会重置倒计时，新方向会用于下一份报告、每周招募及刷新券。' },
        ],
        cta: { label: '前往青训球探网', screen: 'youth' },
      },
      {
        id: 'sponsor-bounty',
        badge: '俱乐部经营',
        badgeTone: 'gold',
        shortTitle: '赞助商悬赏',
        title: '赞助商短期悬赏合约，赛程中段抢金又涨粉',
        subtitle: '常规赛定期送达二选一短期目标，达标即奖、未达标不扣现金',
        summary: '常规赛中会分批收到赞助商发来的 3–4 轮短期悬赏邀约，可从两份不同风格的挑战中二选一接单。达标立即发放奖金与球迷，未达标也没有现金罚款。',
        image: 'assets/facilities/facility-sponsor.webp',
        imagePos: '50% 45%',
        accent: '#efbd5a',
        icon: 'coin',
        chips: ['二选一自由接单', '达标即时发奖', '未达标无罚款'],
        highlights: [
          { icon: 'flag', label: '多样短期赛场目标', detail: '涵盖抢分冲刺、连续零封、火力全开、客场破冰、青春风暴与豪门阻击等挑战。' },
          { icon: 'coin', label: '按级别缩放收益', detail: '合约奖金与球迷增长按当前联赛级别匹配，独立于董事会考核与 FFP 工资帽。' },
          { icon: 'info', label: '总览实时追踪进度', detail: '接单后可在首页悬赏条与「俱乐部 → 董事会」随时查看当前进度与往期履历。' },
        ],
        cta: { label: '查看赞助商悬赏', screen: 'club', clubTab: 'board' },
      },
      {
        id: 'rivalry-derby',
        badge: '赛场氛围',
        badgeTone: 'warn',
        shortTitle: '宿敌与德比',
        title: '宿敌与德比战系统，每一场恩怨对决都载入档案',
        subtitle: '传统德比与跨季动态结仇，点燃主场票房与赛前交锋火药味',
        summary: '同赛区传统德比自动激活；联赛争冠贴身缠斗、杯赛淘汰赛宿怨或转会挖角恩怨也会沉淀为俱乐部宿敌档案，最多记录 3 支活跃宿敌。',
        image: 'assets/banners/banner-home-matchday.webp',
        imagePos: '50% 45%',
        accent: '#f97316',
        icon: 'flag',
        chips: ['经典德比 + 动态结仇', '主场门票与涨粉加成', '德比头版战报'],
        highlights: [
          { icon: 'stadium', label: '主场票房与胜场涨粉', detail: '德比战主场享有额外门票收入加成，赢下德比额外提升球迷增长并提振更衣室士气。' },
          { icon: 'analytics', label: '全界面德比预告', detail: '首页下一轮、赛程表与对手球探报告醒目标注德比热度与历史交锋战绩，赛后优先登上足坛头条。' },
          { icon: 'club', label: '超级 AI 赛前交锋', detail: '遇上超级 AI 宿敌时，赛前还可能触发名帅专属德比放狠话，社区话题感拉满。' },
        ],
        cta: { label: '查看宿敌与德比档案', screen: 'club', clubTab: 'board' },
      },
      {
        id: 'talent-and-tycoon',
        badge: '新星与风云',
        badgeTone: 'gold',
        shortTitle: '觉醒与财团',
        title: '年轻球员潜力觉醒 & 顶级财团入驻风云',
        subtitle: '用实战历练激发新秀成长上限，在财团搅局的转会窗捕捉良机',
        summary: '年轻新秀在正式比赛积累出场并打出高光表现后，有机会触发潜力觉醒，永久拓展个人属性上限；同时联赛不定期出现顶级财团入驻 AI 俱乐部，带来更活跃的转会博弈。',
        image: 'assets/banners/banner-transfer.webp',
        imagePos: '55% 45%',
        accent: '#36cbb9',
        icon: 'swap',
        chips: ['新秀实战潜力觉醒', '球探「值得跟踪」短评', '顶级财团入驻事件'],
        highlights: [
          { icon: 'search', label: '留心球探参考短评', detail: '自由市场与考察列表中部分年轻球员会附带「值得跟踪」短评，适合作为重点观察线索。' },
          { icon: 'training', label: '实战觉醒拓展上限', detail: '觉醒会直接提高对应主属性或隐藏属性的个人上限（当前能力不变），已练满球员也能重获培养空间。' },
          { icon: 'coin', label: '财团注资搅动转会窗', detail: '带金色「财团」徽记的 AI 俱乐部在入驻当季和下一季各获一笔等额注资，仍需遵守 FFP。可以留意它们的引援需求。' },
        ],
        cta: { label: '前往自由市场淘宝', screen: 'transfer', transferTab: 'free' },
      },
      {
        id: 'age-valuation',
        badge: '转会市场',
        badgeTone: 'gold',
        shortTitle: '身价年龄加权',
        title: '身价年龄动态加权上线，把握买低卖高建队周期',
        subtitle: '年轻球员随年龄成长、黄金巅峰期享市场溢价、高龄老将身价逐年折旧',
        summary: '第 7 赛季起，球员基础身价在原有能力估值之外正式引入年龄动态加权，且门将与非门将分轨计算。转会市场、竞拍、AI 报价与球员详情页均实时展示年龄阶段与加权明细。',
        image: 'assets/s7/staff-negotiation_director.webp',
        imagePos: '50% 35%',
        accent: '#f5b841',
        icon: 'coin',
        chips: ['年轻成长升值', '黄金巅峰期溢价', '高龄老将性价比'],
        highlights: [
          { icon: 'training', label: '年轻新星低位建仓', detail: '年轻球员处于成长期，入队身价相对温和，随年龄增长逐步迈向巅峰价值。' },
          { icon: 'coin', label: '黄金巅峰期享溢价', detail: '当打之年的核心球员享有市场溢价，是高价套现或以核换血的最佳窗口（门将巅峰窗口更晚）。' },
          { icon: 'swap', label: '老将即战力更亲民', detail: '步入高龄折旧期后身价自然回落，适合作为低成本短期补强与过渡拼图，悬停身价即可查看完整估价依据。' },
        ],
        cta: { label: '前往转会市场查看', screen: 'transfer', transferTab: 'free' },
      },
    ],
  },
  6: {
    seasonIndex: 6,
    kicker: 'SEASON 6 · 新赛季开启',
    headline: '第 6 赛季 · 绿茵牌局与传奇传承',
    tagline: '上天梯打绿茵牌局，带队挑战传奇豪门。新赛季开局，别忘了重算引援预算、为核心球员选好默契搭档。',
    topbarLabel: 'S6 新玩法',
    startButtonLabel: '开启第 6 赛季',
    slides: [
      {
        id: 'pitch-cards',
        badge: 'S6 赛季活动',
        badgeTone: 'gold',
        shortTitle: '绿茵牌局',
        title: '全新活动「绿茵牌局」开启天梯对决',
        subtitle: '六回合争三路，赢下两路就赢',
        summary: '点一张手牌，再选左、中、右任一路。双方同时翻牌，战力高的一方领先。第六回合结束时比领先路数，路数相同再比总战力。',
        image: 'assets/banners/banner-season-cups.webp',
        imagePos: '68% 45%',
        accent: '#f5b841',
        icon: 'badge',
        chips: ['开包集卡构筑', '异步镜像天梯', '限定称号「绿茵牌圣」'],
        highlights: [
          { icon: 'bag', label: '每日与胜场卡包', detail: '开局赠送卡包，每日免费领取并可通过对局获胜赢取额外卡包与分解合成。' },
          { icon: 'tactics', label: '同时翻牌', detail: '每路每方最多放四张牌。翻牌前可以撤回，留点位置给最后一轮。' },
          { icon: 'star', label: '段位晋升与赛季奖励', detail: '从 D 到 S 逐级攀升，解锁段位奖励与专属称号「绿茵牌圣」。' },
        ],
        cta: { label: '前往绿茵牌局', screen: 'events' },
      },
      {
        id: 'chemistry-rework',
        badge: '默契重做',
        badgeTone: 'gold',
        shortTitle: '职责默契',
        title: '默契系统重做 · 职责专属实战技与手动锁定',
        subtitle: '不同职责搭档觉醒专属配合效果，最多锁定 3 位核心搭档',
        summary: '职责决定球员怎么踢。影锋更常在中场与后卫线之间接球突破，支点中锋能背身回做，也会在禁区内抢点，出球中卫受压时更倾向于安全传递。搭档默契不再统一加属性，而是解锁直塞、撞墙二过一等配合。',
        image: 'assets/facilities/facility-tactics.webp',
        imagePos: '55% 45%',
        accent: '#c084fc',
        icon: 'tactics',
        chips: ['职责专属配合技', '3 槽手动锁定', '五大全新球员职责'],
        highlights: [
          { icon: 'star', label: '三档成长觉醒实战技', detail: '默契随共同出场与合练成长，达 50% / 80% / 100% 依次解锁更高档位配合效果。' },
          { icon: 'lock', label: '手动锁定核心搭档', detail: '每名球员场上最多同时生效 3 条默契技，可手动锁定最契合战术的搭档。' },
          { icon: 'lineup', label: '五大新职责同步上线', detail: '新增内收边卫、进攻翼卫、节拍器、肋部前腰与逼抢前锋，战术搭配更丰富。' },
        ],
        cta: { label: '前往阵容配置默契与职责', screen: 'lineup' },
      },
      {
        id: 'club-budget',
        badge: '俱乐部经营',
        badgeTone: 'gold',
        shortTitle: '引援与经营',
        title: '引援预算，别只看成交价',
        subtitle: '报价前看净花费额度，签约前看薪资帽',
        summary: '大额交易新增买方印花税。本季交易市场净花费（买人支出减去卖人收入）超过联赛免税额后，超出部分还会产生附加税。即使是免签，基础能力较高的球员也可能要求签字费。',
        image: 'assets/banners/banner-transfer.webp',
        imagePos: '55% 45%',
        accent: '#f5b841',
        icon: 'coin',
        chips: ['引援税费', '门票与奖金', '连续超帽'],
        highlights: [
          { icon: 'coin', label: '联赛收入', detail: '排名奖金差距缩小。门票计收人数按联赛级别设上限，降级不会扣掉已有球迷。' },
          { icon: 'club', label: '星联杯跨级对决', detail: '遇到更高级别的球队，无论输赢，整场门票收入都归你的俱乐部。' },
          { icon: 'lineup', label: '连续重度超帽', detail: '连续多个赛季重度超帽，奢侈税和联赛收入扣成会加重。签约前先检查计帽总额。' },
        ],
        cta: { label: '查看 FFP 薪资帽', screen: 'club', clubTab: 'ffp' },
      },
      {
        id: 'position-complex',
        badge: '新设施',
        badgeTone: 'gold',
        shortTitle: '专项训练',
        title: '绿茵专项训练综合体',
        subtitle: '从最近几场失误中，挑出最值得补强的位置',
        summary: '前锋常丢单刀，还是中场一被逼抢就丢球？五座专项馆分别改善锋线、防线、中场、两翼和门将的场上表现，不直接增加球员面板属性。',
        image: 'assets/facilities/facility-stadium.webp',
        imagePos: '50% 45%',
        accent: '#78d7af',
        icon: 'stadium',
        chips: ['五座专项馆', '分级建设', '长期训练'],
        highlights: [
          { icon: 'tactics', label: '按战术需求选馆', detail: '打边路可先改善突破与传中，防守高球吃力可先补强防线或门将。' },
          { icon: 'coin', label: '预留现金', detail: '专项馆直接消耗俱乐部现金，不使用普通设施预算，也不占工资帽。' },
          { icon: 'club', label: '安排施工顺序', detail: '全队共用一支施工队。先查看下一项里程碑和工期，完工后再安排下一座馆。' },
        ],
        cta: { label: '前往俱乐部设施', screen: 'club', clubTab: 'facilities' },
      },
      {
        id: 'pve-super-league',
        badge: '单人挑战',
        badgeTone: 'gold',
        shortTitle: '传奇超级联赛',
        title: '传奇超级联赛',
        subtitle: '带上自己的 23 人阵容，十场比赛争冠军',
        summary: '在「挑战 → 传奇超级联赛」中选择一支传奇豪门，先打一场演练。演练不消耗正式参赛资格，也不会影响俱乐部球员状态。',
        image: 'assets/banners/banner-challenge-legend.webp',
        imagePos: '65% 45%',
        accent: '#fb923c',
        icon: 'flag',
        chips: ['单场演练', '十场抢分', '专属球衣与称号'],
        highlights: [
          { icon: 'club', label: '如何报名', detail: '在传奇挑战中击败全部十支 SSS 球队后，选出 23 人报名。每赛季可正式参赛一次。' },
          { icon: 'stadium', label: '如何争冠', detail: '与十支豪门各踢一场，按积分排名。伤停和体能会带到下一场，记得轮换。' },
          { icon: 'tactics', label: '30′ / 60′ 临场节点调整', detail: '支持整场托管或在中途关键节点存档调整心态与换人，节奏由你掌控。' },
        ],
        cta: { label: '前往挑战模式', screen: 'challenge' },
      },
      {
        id: 'opponent-report',
        badge: '赛前准备',
        badgeTone: 'good',
        shortTitle: '球探与超级AI',
        title: '对手球探报告 & 超级 AI 名帅登场',
        subtitle: '赛前洞察对手核心威胁与气温消耗，迎战极具个性的名帅俱乐部',
        summary: '在首页下一轮预告或赛季页展开对手球探报告，查看近期战绩、重点盯防球员、气温体能预估与战术建议；联赛同步引入具备鲜明打法与引援偏好的「超级 AI」名帅俱乐部。',
        image: 'assets/banners/banner-home-matchday.webp',
        imagePos: '50% 45%',
        accent: '#36cbb9',
        icon: 'analytics',
        chips: ['球探报告与气温预估', '超级 AI 名帅档案', '赛前换人托管'],
        highlights: [
          { icon: 'club', label: '超级 AI 名帅个性', detail: '悬停机器人徽记或点开俱乐部详情，查看名帅的战术偏好、比赛计划与引援思路。' },
          { icon: 'tactics', label: '锁定对手进攻核心', detail: '结合常用阵型与近期进球/助攻榜，针对性布置防线与盯防策略。' },
          { icon: 'weather', label: '气温与体能预估', detail: '赛前提前查看气温、风向与预计 90 分钟体能消耗，合理安排轮换与换人。' },
        ],
        cta: { label: '查看赛前球探报告', screen: 'season' },
      },
      {
        id: 'player-career',
        badge: '俱乐部故事',
        badgeTone: 'good',
        shortTitle: '生涯与名人堂',
        title: '从初次登场到告别战，铭记传奇号码',
        subtitle: '跨季追踪本队职业生涯，见证老将主场谢幕与球衣传承',
        summary: '在球员详情查看跨赛季本队职业生涯履历；赛季末为即将退役的老将安排主场告别战，并在俱乐部名人堂永久珍藏退役档案、封存或传承传奇球衣号码。',
        image: 'assets/banners/banner-youth.webp',
        imagePos: '50% 40%',
        accent: '#6ed299',
        icon: 'club',
        chips: ['跨季生涯履历', '主场告别战', '名人堂与球衣传承'],
        highlights: [
          { icon: 'stadium', label: '主场告别日', detail: '联赛最后一个主场自动提醒即将退役的老将，安排出场即可留下专属告别战记录。' },
          { icon: 'badge', label: '传奇号码退役与传承', detail: '名人堂支持退役功勋号码，也可在解封后将传奇战袍传承给新一代接班人。' },
          { icon: 'star', label: '永久退役档案', detail: '完整记录离队传奇在本队的出场、进球、助攻、冠军与个人奖项。' },
        ],
        cta: { label: '前往俱乐部名人堂', screen: 'club', clubTab: 'hall-of-fame' },
      },
      {
        id: 'season-honours',
        badge: '荣誉与界面',
        badgeTone: 'gold',
        shortTitle: '赛季个人荣誉',
        title: '赛季个人荣誉评选 & FM 风格界面升级',
        subtitle: '角逐金球奖与赛季最佳阵容，全界面升级标题层级与关键字分色',
        summary: '赛季页每轮实时追踪金球奖、最佳新人（U21）、金靴、助攻王、金手套与最佳阵容候选；球探报告、文字直播与战报诊断同步升级 FM 风格阅读体验。',
        image: 'assets/banners/banner-achievements.webp',
        imagePos: '50% 45%',
        accent: '#efbd5a',
        icon: 'star',
        chips: ['金球奖与最佳阵容', '历届荣誉殿堂', 'FM 风格关键字分色'],
        highlights: [
          { icon: 'star', label: '六大个人荣誉与最佳阵', detail: '按本赛区联赛表现实时更新候选名单，常规赛收官定榜并写入球员生涯。' },
          { icon: 'club', label: '历届荣誉存档', detail: '每个赛季定榜后自动写入历届荣誉与球员个人生涯履历，记录俱乐部黄金时代。' },
          { icon: 'flag', label: 'FM 风格信息高亮', detail: '球探报告、文字直播与战报诊断全面升级标题层级与关键字分色，阅读更直观。' },
        ],
        cta: { label: '查看赛季荣誉榜', screen: 'season' },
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
