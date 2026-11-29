export const FAQ_REFUSAL = '我只回答《FM 世界》的公开玩法。可以问我在线人数、赛程、杯赛冠军、版本、注册状态，也可以问培养、阵容或转会玩法。'

export type ApprovedReply = { id: string; topic: string; text: string }
type Topic = { match: RegExp; replies: readonly ApprovedReply[] }

const POINTS = '(?:培养点|训练点|技能点)'
const BATCH = '(?:一键)?批量(?:培养|训练)'
const HOW = '(?:怎么|如何|哪里|在哪(?:里)?)'

// These whole-question matches are only the built-in fallback, not a gate for the configured LLM.
const TOPICS: readonly Topic[] = [
  {
    match: new RegExp(`^(?:${[
      `${BATCH}(?:怎么(?:用|花|扣|投入|消耗)?${POINTS}?|(?:能|可以|能不能)(?:用|花)${POINTS}(?:吗)?|(?:为什么|为啥)?(?:不能|无法)用${POINTS}|${POINTS}(?:怎么(?:用|花|扣|投入|消耗)|怎么回事)?)?`,
      `(?:怎么|如何)(?:设置|开始|使用|进行)?${BATCH}`,
      `(?:为什么|为啥)${BATCH}(?:不能|无法)用${POINTS}`,
      `${HOW}(?:获得|获取|拿到|用|使用|花|投入|查看)${POINTS}`,
      `${POINTS}(?:怎么(?:用|花|加|扣|获得|获取|拿|赚|分配)|有什么用|是什么|有哪几档|不够怎么办|在哪里用)?`,
    ].join('|')})$`, 'u'),
    replies: [
      { id: 'training_points', topic: '如何在批量培养投入点数及自动降档', text: '在培养总览勾选球员，可在每名球员的「培养点」栏选 0／10／20／30 点。仅在新开一轮时扣点，进行中的培养沿用原档；余额不足时会自动降档。分解未装备且未锁定的球员卡可以获得培养点。' },
      { id: 'earn_training_points', topic: '如何获得培养点', text: '在「库存」分解未装备、未锁定的球员卡即可获得共享培养点；批量培养的自动分解也会补充培养点。' },
    ],
  },
  {
    match: /^(?:(?:青训)?(?:高级|特级)指导|青训指导)(?:有什么用|是(?:什么|干什么的)|怎么(?:买|用|兑换)|多少钱|多少(?:个)?碎片|有什么区别|区别是什么|效果是什么)?$/u,
    replies: [{ id: 'youth_guidance', topic: '如何兑换青训指导以及高级和特级的效果', text: '商店的青训高级指导需 100 碎片，指定球员兑换后青训成长速度变为 3 倍；特级指导需 200 碎片，球员留营到期就能达到个人潜力上限。每人每种限兑一次。' }],
  },
  {
    match: /^(?:青训(?:球员|学员)?(?:怎么(?:招募|培养|提拔|毕业|制卡)|能(?:培养|制卡)吗|什么时候(?:能|可以)?提拔)?|(?:怎么|如何)提拔青训(?:球员|学员)?)$/u,
    replies: [{ id: 'youth_academy', topic: '青训计划、提拔与制卡', text: '在「青训」页管理在营球员、训练方向和提拔。青训球员正式提拔后才可参与培养制卡。普通培养不保证留营到期时达到个人潜力上限。' }],
  },
  {
    match: /^(?:位置熟练度(?:是什么|有什么用|怎么(?:看|练|提升|计算))?|(?:怎么|如何)(?:查看|练习|提升|训练)位置(?:熟练度)?|(?:边后卫|边锋|翼卫)(?:和|与|、)(?:边后卫|边锋|翼卫)(?:有什么区别|怎么区分|的熟练度怎么算)|(?:怎么|如何)(?:筛选|找)(?:边后卫|边锋|翼卫))$/u,
    replies: [{ id: 'position_proficiency', topic: '细分位置的熟练度和筛选', text: '左／右边后卫、翼卫和边锋分别计算熟练度。在「战术」页选中一个首发位置，球员表就按这个位置显示熟练度和有效评分；也可在培养中训练具体位置。转会市场可按主位置分别筛选边后卫／翼卫和边锋。' }],
  },
  {
    match: /^(?:(?:(?:在哪(?:里)?|怎么|如何)(?:看|查看|装备|配置|使用))(?:技能书|书库)|(?:技能书|书库)(?:怎么(?:用|看|装备|配置|合并)|在哪里|能不能重复|会重复吗|有什么用)?|批量培养(?:怎么|能不能)(?:用|装备|配置)技能书)$/u,
    replies: [{ id: 'skill_books', topic: '技能书的查看、装备与去重', text: '在「库存 → 技能书」查看已拥有的书。培养前可为每个球员单独装备技能书；批量培养也能单独配置。同一技能的技能书只保留最高稀有度。' }],
  },
  {
    match: /^(?:战术(?:怎么(?:设置|调|保存))?|(?:怎么|如何)(?:设置|保存|调整)(?:战术|阵型|首发(?:阵容)?)|教练检查(?:是什么|有什么用|怎么看)?|被克制阵容(?:是什么意思|是什么|怎么看)?|(?:什么时候锁阵|(?:锁阵|锁定阵容)(?:是什么|是什么意思|后还能改吗|什么时候生效)?))$/u,
    replies: [
      { id: 'tactics_and_lock', topic: '设置战术、保存阵容、锁阵', text: '在「战术」页调整阵型、首发、职责和球队指令，记得点「保存阵容」。联机赛前锁阵后，本轮无法再修改首发阵容。' },
      { id: 'coach_check', topic: '教练检查或被克制阵容是什么意思', text: '「战术 → 教练检查」会按当前设置给一条对位提醒，包括可能的对手打法和调整建议。它只作参考，不影响比赛结算。' },
    ],
  },
  {
    match: /^(?:(?:赛程|联赛赛程|联赛积分榜|积分榜)(?:在哪(?:里)?(?:看|查|查看)?|怎么(?:看|查|查看))?|(?:怎么|如何|在哪(?:里)?)(?:看|查|查看)(?:赛程|联赛赛程|联赛积分榜|积分榜))$/u,
    replies: [
      { id: 'season_schedule', topic: '查看联赛赛程与比赛轮次', text: '打开「赛季」页查看联赛积分榜和各轮赛程；想看其他赛区，可到「世界」页切换联赛。' },
    ],
  },
  {
    match: /^(?:(?:转会|挂牌|竞拍|非卖品|自由球员)(?:玩法|怎么玩|怎么(?:买|卖|签|设置|取消|竞拍|出价)|是什么|有什么用)?|(?:怎么|如何)(?:买|签)(?:自由球员|AI球队的球员)|(?:怎么|如何)(?:设置|取消)非卖品|(?:怎么|如何)挂牌(?:出售)?球员)$/iu,
    replies: [{ id: 'transfers', topic: '转会、竞拍和非卖品', text: '在「转会」页可挂牌出售、向 AI 球队谈判或去自由球员市场。联机自由球员通过「全服竞拍」签约；不想收到 AI 报价的球员，可以在挂牌出售页设为「非卖品」。' }],
  },
  {
    match: /^(?:你好|你是谁|帮助|菜单|能问什么|能做什么|怎么用|如何提问)$/u,
    replies: [{ id: 'help', topic: '小助手能做什么', text: '我是小助手，只回答《FM 世界》的公开玩法。试试问我「批量培养怎么用培养点？」或「青训特级指导有什么用？」' }],
  },
]

/** Player-visible knowledge only; never include source code, private records or unreleased designs. */
export const PUBLIC_GAME_GUIDE = [
  ...TOPICS.flatMap(topic => topic.replies.map(({ topic, text }) => `${topic}：${text}`)),
  '从 AI 球队买人：打开「转会 → 从 AI 球队买人」，按球队、位置或姓名找球员，可勾选「仅看可谈」。比较要价与可用转会资金，选好目标后点「谈判」，俱乐部与球员都同意才能签约。非卖品不可谈，不是出价就保证成交。',
  '买自由球员：联机打开「转会 → 全服竞拍」，查看起拍价、当前价、剩余时间及可用资金；竞拍进行中的其他出价会占用可用资金。单机自由球员走谈判。',
  '卖人：打开「转会 → 挂牌出售」，为球员设置要价并挂牌，可取消挂牌。挂牌出售成交后，该球员的所有培养卡会销毁，锁定卡也不例外；挂牌前可先回收不需要的卡。',
  '预算与补强：转会页显示可用转会预算、自有余额和竞拍占用。预算有限时，可以先按阵容缺口筛位置，再比较可谈球员的要价与原始 CA；不猜实际签约价格。没有公开的球员或名单数据时，请引导去转会页查看。',
  '公开数据位置：在「世界」查看各赛区与公开球队名单；在「杯赛」选择赛事可查看历届冠军；顶栏版本号打开更新说明。没有当前统计或具体结果时，不得编造。',
  '战报、首发和战术分析只依据本条消息附带的公开分享摘要。没有相应附件时，提示先附「战报」「首发」或「战术」卡片。',
].join('\n')

export function normalizeFaqQuestion(question: string): string {
  return question.normalize('NFKC').replace(/\s+/gu, '')
    .replace(/^[,，:：]+/u, '')
    .replace(/^(?:请问|请帮我|麻烦帮我|麻烦|帮我|想问一下|想问下|请)[,，:：]?/u, '')
    .replace(/^(?:在)?(?:《FM世界》|FM世界|本游戏|游戏(?:里面|里|内))[里内的:：，,]*/iu, '')
    .replace(/[?!.。]+$/u, '')
}

export function approvedReplies(question: string): readonly ApprovedReply[] | undefined {
  const normalized = normalizeFaqQuestion(question)
  const topic = TOPICS.find(entry => entry.match.test(normalized))
  if (!topic) return undefined
  // The built-in first choice remains useful when no external model is configured.
  const prefer = /^(?:教练检查|被克制阵容)/u.test(normalized) ? 'coach_check'
    : /(?:获得|获取|拿到|赚)/u.test(normalized) ? 'earn_training_points' : ''
  const first = topic.replies.find(item => item.id === prefer)
  return first ? [first, ...topic.replies.filter(item => item !== first)] : topic.replies
}
