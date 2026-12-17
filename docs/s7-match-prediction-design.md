# S7 新玩法设计：每日赛事预测（Match Prediction）

> 目标赛季：第 7 赛季（S7）及后续赛季
> 定位：每日轻量互动玩法，围绕 **18:00 联赛黄金档的 AI vs AI 势均力敌焦点战** 展开，增强全服日常活跃、观赛代入感与社区讨论热度，同时严控经济通胀与反作弊风险。

---

## 一、核心玩法概览

1. **每日 1 期、固定 3 场**：
   - 每天自动锁定 **北京时间 18:00 联赛轮次**（对应全服每日 6 轮联赛中的晚间黄金档 `02:00 / 06:00 / 10:00 / 14:00 / 18:00 / 22:00`）。
   - 从 **冠军联赛（`champions`）**、**精英联赛（`division1`）**、**先锋联赛（`division2`）** 三个级别中，**各精选 1 场势均力敌的 AI vs AI 对阵**，每天共 **3 场**，全服玩家看到完全相同的 3 场竞猜题目。
2. **纯 AI vs AI 杜绝打假球**：
   - 候选比赛必须满足**主客双方均为无主 AI 俱乐部**，从根源上杜绝真人玩家通过换白卡、排弱阵操纵比赛结果套利。
3. **双维度预测（胜平负 + 进球数）**：
   - **必选 · 胜平负（1X2）**：预测主胜 / 平局 / 客胜，可选择下注档位。
   - **进阶 · 进球数预测**：预测全场总进球区间（如 `0–1 球` / `2–3 球` / `4+ 球`），猜中获得额外奖金与积分加成。
4. **3 场全中额外奖励（三串一 / 大满贯）**：
   - 当天 3 场「胜平负」全部猜中 → 额外领取 **「三场全中」大满贯奖励**（额外金币 + 商店点券 / 培养道具）。
   - 当天 3 场「胜平负 + 进球区间」全部猜中 → 额外触发 **「完美预言家」** 稀有奖励与成就进度。

---

## 二、每日选场规则（势均力敌 AI vs AI 算法）

### 2.1 题目生成与封盘时间线
- **开盘时间**：每日 **10:00 轮次结束后**（或当日 06:00 起，只要 18:00 对应轮次赛程已确定）即可公开展示当日 3 场对阵、双方近期战绩、首发 RANK、球探简报与天气预报，方便玩家白天分析下注。
- **封盘时间**：**17:50**（与联赛赛前 10 分钟锁阵窗口 `LINEUP_LOCK_MS` 严格对齐）。封盘前可自由修改预测与注码；封盘后锁定不可撤销或更改。
- **结算时间**：**18:00 联赛赛果正式公布后** 自动结算并发放奖励（支持上线自动领取或手动一键领取）。

### 2.2 候选过滤与势均力敌评分
对每个联赛级别（`champions` / `division1` / `division2`）独立执行：

1. **硬性过滤**：
   - 属于当日 18:00 联赛轮次；
   - 主队与客队均为无主 AI 俱乐部（`!owners[homeId] && !owners[awayId]`）；
   - 比赛尚未开球且未取消。
2. **势均力敌评分（越低越接近，优先入选）**：
   - `powerGap = |rank(home) - rank(away)|`（主客队当前战力/阵容评分差，权重 `0.55`）
   - `tableGap = |points(home) - points(away)|`（当前联赛积分差，权重 `0.30`）
   - `formGap = |recent5Pts(home) - recent5Pts(away)|`（近 5 轮积分差，权重 `0.15`）
   - **看点微调**：若两队同处争冠区（前 6）或保级区（后 6），给予小幅优先级加权（`-5%` 差距分），提升焦点战话题度。
   - 确定性打破平局：使用 `splitSeed(worldSeed, 'prediction-' + seasonIndex + '-' + dateKey + '-' + tier)`，保证重启与多端结果完全一致。
3. **极端兜底策略**（如某级别当日 18:00 恰好全是真人参与的比赛）：
   - 优先从同级别相邻轮次（如当日 22:00，次选 14:00）选取势均力敌的 AI vs AI 场次；
   - 若整个赛季某级别全由真人占满无 AI vs AI，则从其他级别的次优 AI vs AI 焦点战补足第 3 场，确保每日稳定 3 场不断档。

---

## 三、竞猜模式、赔率与奖励设计

### 3.1 下注方式（轻度投入 + 免费参与）
为兼顾「新手零负担体验」与「老玩家博弈乐趣」，同时避免变成无限印钞机：

- **每日免费预测券**：每位玩家每天自动获赠 **1 组免费基础预测资格**（3 场均可 0 成本提交胜平负 + 进球预测，猜中即可拿基础奖励，不会因没钱错过活动）。
- **可选金币加注档位**（单场 3 档可选，按玩家所在联赛级别缩放，设严格上限）：
  - **免费档**：投入 `0`，单场猜中获基础积分/小额金币奖励；
  - **轻注档**：先锋 `5,000` / 精英 `20,000` / 冠联 `50,000`；
  - **重注档**：先锋 `15,000` / 精英 `60,000` / 冠联 `150,000`；
  - 单日 3 场总下注上限严格锁定在合理范围内，且不允许透支俱乐部余额或触发 FFP 欠税（余额不足时仅可选免费档或低档）。

### 3.2 胜平负（1X2）赔率与回报
开盘时根据双方赛前实力差与主场优势计算隐含胜平负概率，给出清晰、无套利空间的固定参考赔率（保留约 `5%–8%` 抽水，确保长期期望值健康、不引发全服金币通胀）：

| 选项类型 | 典型参考赔率（含本金） | 说明 |
|---|---:|---|
| 略占优方（小热） | `1.95 – 2.25` | 势均力敌对阵中略占主场或实力优势一方 |
| 均势双方 | `2.30 – 2.65` | 实力与状态几乎持平 |
| 平局 | `2.80 – 3.30` | 常规联赛平局概率约 25%–30% |
| 略处下风方（小冷） | `2.65 – 3.40` | 客场或微弱劣势方爆冷 |

> 注：所有赔率在当日开盘生成题目时即固化写入共享世界快照，开盘后不再波动，避免玩家卡点刷赔率。

### 3.3 进阶玩法：总进球区间预测
每场在「胜平负」之外，可额外选择全场总进球区间（独立结算，不影响胜平负判定）：

| 区间选项 | 说明 | 参考倍率 / 额外奖励 |
|---|---|---|
| `0–1 球` | 胶着防守战 | 额外返还单场注码 `× 0.8`（免费档发固定点券/金币） |
| `2–3 球` | 标准攻防节奏 | 额外返还单场注码 `× 0.6` |
| `4+ 球` | 对攻进球大战 | 额外返还单场注码 `× 1.1` |

- **可选彩蛋（二期扩展）**：允许额外填写「精确比分」（如 `2:1`），不增加额外下注成本，猜中触发全服聊天播报 + 少量商店点券彩蛋奖励。

### 3.4 3 场全中额外奖励（三串一 / 满贯）
只要当日 **3 场全部参与**（无论免费档还是金币档），根据命中情况发放阶梯额外奖励：

| 达成条件 | 额外奖励（与单场结算叠加） |
|---|---|
| **3 场胜平负全中（三串一）** | 额外奖励 **3 场有效总回报的 +30%**（免费档固定奖励：`+30` 商店点券 + 按级别保底金币） |
| **3 场进球区间全中** | 额外奖励 `+25` 商店点券 |
| **3 场胜平负 + 3 场进球全中（完美 6/6）** | 额外奖励 `+80` 商店点券 + 培养道具/技能刷新券 + 触发全服播报 + 累计「绿茵预言家」称号进度 |

### 3.5 与 FFP / 俱乐部扣费机制的隔离原则
- 赛事预测属于**独立轻量互动账本**：
  - 预测派奖按固定规则直接结算，不计入联赛每轮毛收入、不触发 FFP 收入预扣；
  - 同样，俱乐部若处于 FFP 扣费/欠税/收入预扣状态，**原有扣费照常执行**，但不影响第三方激励或对手收益（例如星联杯跨级赛中，高级别球队即便处于 FFP 扣费状态，其自身扣费照扣，低级别对手仍照常获得完整主场/跨级门票收入，互不抵消）。
  - 余额低于 FFP 安全底线或存在 FFP 欠税的俱乐部，仅可使用「每日免费预测资格」，禁止使用金币加注档位，防止借竞猜规避或恶化财政危机。

---

## 四、数据结构规划

### 4.1 共享世界（`sharedWorld.predictions`）
```ts
export type MatchPredictionOutcome = 'home' | 'draw' | 'away'
export type MatchPredictionGoalsBand = '0-1' | '2-3' | '4+'

export interface DailyPredictionFixture {
  slotIndex: 0 | 1 | 2          // 0=冠联, 1=精英, 2=先锋
  tier: TierId
  divisionId: string
  round: number
  matchId: string
  kickoffAt: number
  lockAt: number                // kickoffAt - LINEUP_LOCK_MS (17:50)
  homeId: string
  homeName: string
  awayId: string
  awayName: string
  homeRank: number
  awayRank: number
  odds: { home: number; draw: number; away: number }
  settled?: {
    homeGoals: number
    awayGoals: number
    outcome: MatchPredictionOutcome
    goalsBand: MatchPredictionGoalsBand
  }
}

export interface DailyPredictionSlate {
  dateKey: string               // YYYY-MM-DD (UTC+8)
  seasonIndex: number
  createdAt: number
  lockAt: number
  fixtures: [DailyPredictionFixture, DailyPredictionFixture, DailyPredictionFixture]
  settledAt?: number
}
```

### 4.2 玩家存档（`game.predictions`）
```ts
export interface PlayerPredictionPick {
  matchId: string
  outcome: MatchPredictionOutcome
  goalsBand?: MatchPredictionGoalsBand
  stake: number                 // 0 表示免费档
}

export interface PlayerPredictionTicket {
  dateKey: string
  seasonIndex: number
  submittedAt: number
  picks: PlayerPredictionPick[] // 1–3 场（3 场全投才可触发三串一大满贯）
  settled?: {
    outcomeHits: number         // 0–3
    goalsHits: number           // 0–3
    payoutGold: number
    bonusGold: number
    bonusShopPoints: number
    perfectSweep: boolean       // 3/3 胜平负且 3/3 进球
    claimedAt: number
  }
}

export interface PlayerPredictionState {
  tickets: PlayerPredictionTicket[] // 保留近 30 期记录
  stats: {
    totalPicks: number
    outcomeHits: number
    goalsHits: number
    threeOfThreeCount: number
    perfectSweepCount: number
    currentFullStreak: number       // 连续三场全中天数
    bestFullStreak: number
  }
}
```

---

## 五、服务端调度与防作弊校验

1. **生成时机**：`MatchScheduler` 每次推进世界时钟时，若当日（UTC+8）18:00 对应轮次存在且尚未生成 `DailyPredictionSlate`，自动按确定性选场算法生成并随共享世界持久化。
2. **提交接口**（`POST /api/predictions/submit`）：
   - 服务端权威校验 `now < slate.lockAt`（17:50 封盘后直接拒绝）；
   - 校验 `stake` 为允许的 3 个档位之一、余额充足且不触发安全垫/欠税违规；
   - 支持封盘前重复提交覆盖（退回差额或补扣差额，原子保存）。
3. **自动结算**：
   - 当日 3 场 `matchId` 全部由 `MatchScheduler` 公布赛果后，回填 `slate.fixtures[i].settled` 与 `slate.settledAt`；
   - 玩家上线同步或调用领奖接口时，按 `dateKey` 幂等结算（`ticket.settled` 仅写入一次，防重复发奖）。
4. **单机 / 离线模式兼容**：
   - 单机模式可按相同选场逻辑从当前联赛即将进行的 AI vs AI 场次生成预测卡片，随轮次推进结算，保证单机与联机功能一致。

---

## 六、前端 UI 与交互规划

1. **入口**：
   - **总览页**：在 10:00–17:50 未下注期间展示轻量提醒条「今日 18:00 赛事预测已开盘（3 场 AI 焦点战）」；18:00 结算后提示待领奖结果。
   - **活动 / 赛事页**：新增「赛事预测」子页，展示当日 3 场对阵卡片（分别标注 **冠军联赛 / 精英联赛 / 先锋联赛**）。
2. **单场卡片内容**：
   - 双方队徽、联赛排名、首发战力、近 5 轮胜平负（W/D/L）、比赛天气与场地提示；
   - 快捷按钮跳转查看双方阵容与球探简报；
   - 「胜 / 平 / 负」三选一按钮（直接显示参考赔率）+ 「总进球 `0–1 / 2–3 / 4+`」可选按钮 + 注码档位切换。
3. **赛后体验**：
   - 18:00 开球后卡片切换为实况/结果态，支持直接点击「观赛 / 像素高光 / 2D 复盘」，让原本没人关注的 AI 对阵变成全服一起围观的焦点战；
   - 页面底部展示「个人预测战绩」「本季全服神预测榜（按命中率 / 3 场全中次数排名）」。

---

## 七、成就与称号联动

| 成就 / 称号 | 达成条件 | 奖励 |
|---|---|---|
| 预言新星 | 首次达成「单日 3 场胜平负全中」 | 商店点券 + 成就点数 |
| 神机妙算 | 累计达成 10 次「单日 3 场胜平负全中」 | 专属称号「神机妙算」 |
| 绿茵预言家 | 单日达成「3 场胜平负 + 3 场进球全中（6/6）」 | 专属称号「绿茵预言家」+ 稀有奖励 |

---

## 八、后续开发与验收清单

- [ ] `src/game/match-prediction.ts`：选场算法、隐含概率与赔率计算、注码校验、幂等结算纯函数
- [ ] `server/match-scheduler.ts` & `server/app.ts`：每日 18:00 题目自动生成、17:50 权威封盘接口、赛后自动回填与幂等派奖
- [ ] `src/ui/screens/predictions.ts`（或接入活动页）：3 场焦点战卡片、赛前简报联动、赛后直达复盘与历史战绩榜
- [ ] `tests/match-prediction.test.ts`：覆盖纯 AI 过滤、势均力敌排序确定性、17:50 封盘拦截、赔率与 3 场全中额外奖励计算、幂等结算、欠税/低余额仅限免费档等边界用例
