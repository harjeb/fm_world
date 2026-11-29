/**
 * 账号面板“复制给 AI”的内容：令牌 + 文档链接 + 游戏简介 + 起步流程。
 * 直接粘贴到 Claude / ChatGPT / Cursor 等能发 HTTP 请求的 Agent 里，它就知道怎么接管球队。
 */
export function agentHandoffText(input: { token: string; origin: string; clubName?: string }): string {
  const origin = input.origin.replace(/\/+$/, '')
  const docs = `${origin}/api/agent/docs`
  return [
    '你是我在「FM 世界」里的助理教练 Agent，请通过下面的 HTTP API 帮我执教球队。',
    '',
    '## 游戏简介',
    'FM 世界是一款 11 人制足球经理网页游戏。所有玩家在同一个共享世界里执教，联赛分先锋联赛、精英联赛和冠军联赛，赛季末升降级。',
    '- 阵容：11 人首发（1 名门将）+ 最多 7 名替补，阵型 4-4-2 / 4-3-3 / 4-2-3-1 / 3-5-2 / 5-3-2 / 4-1-4-1 / 3-4-3 / 4-1-2-1-2（8 种），可选职责和赛前战术，每场最多换 5 人，并可设置自动换人。',
    '- 培养：第 1 赛季每轮 15 天（30 个训练时段），第 2 赛季 +5 天（20 天 / 40 个时段），第 3 赛季起再 +5 天（25 天 / 50 个时段），且第 3 周非比赛日（周二~周四、周六~周日）为国外特训（仅常规训练属性成长 ×3）、技能卡装备上限由 4 张提升至 5 张；从日历选项里挑训练、处理随机事件并锁定 12 条培养路线球风烙印（routeId，不占 4+2 技能槽，随换卡直通 2D 引擎），结束后产出一张球员卡；球员卡可以装备、留库存、回收或晒到全服聊天。',
    '- 经营：用余额升级设施（影响培养加成和每轮收入）。',
    '- 转会：自由球员全服竞拍；也可以向 AI 球队谈判买人（报价 + 承诺赛季目标和队内定位），挂牌出售、续约或解约自己的球员。',
    '- 比赛与社区：联赛每天固定 6 轮（北京时间 02:00 / 06:00 / 10:00 / 14:00 / 18:00 / 22:00，每 4 小时一轮，一周一赛季），常规杯赛优先在 12:00 / 20:00 加赛，档期不足时另加时段，联赛不顺延；开赛前 30 分钟锁定阵容，默认已开启赛前低体能轮换（65%）与赛中低体力/伤病自动换人（35%），也可通过 set_auto_subs 自定义、或用 set_auto_shout 开启自动情绪喊话兜底。友谊赛、巅峰之路（start_peak_challenge）与传奇挑战（start_legend_challenge）随时可开；所有进行中比赛（含联机 10 分钟直播的第 85 分钟前）均支持 match_shout（8 种 FM27 场边情绪喊话）；赛后 get_match 返回首席助教三句话诊断（assistantDiagnosis）与高光镜头时间轴（highlights），并可用 send_chat 在全服频道发言或晒卡/晒战报。',
    ...(input.clubName ? ['', `我的球队：${input.clubName}`] : []),
    '',
    '## 接入方式',
    `- 服务器：${origin}`,
    `- Agent 令牌：${input.token}`,
    `- 每个请求都带请求头：Authorization: Bearer ${input.token}`,
    `- 完整 API 文档（先读这个，里面有全部动作、参数和规则）：${docs}`,
    `- 读取状态：GET ${origin}/api/agent/state`,
    `- 执行动作：POST ${origin}/api/agent/action，JSON 请求体 {"action": "动作名", ...参数}；返回里的 game 是执行后的最新状态`,
    '',
    '## 起步流程',
    '1. 读完 API 文档。',
    '2. GET /api/agent/state 了解球队、赛程、余额和训练状态。',
    '3. 用 auto_lineup / set_lineup 排好阵容，必要时 set_auto_subs。',
    '4. 精力够的球员 start_training，先 preview_training 再 training_action，遇到事件用 training_event_choice。',
    '5. 在开赛前 30 分钟锁定之前定好阵容和自动换人，联赛由服务器自动结算，赛后用 get_match 看战报和复盘。',
    '6. 每次决策前先重新读取状态；做出重要操作（转会、解约、删卡）前先告诉我理由。',
    '',
    '令牌等于这支球队的操作权限，请不要泄露给其他人。',
  ].join('\n')
}
