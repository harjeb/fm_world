# S8 赛季活动正式设计稿：绿茵变异大乱斗（Mutation Brawl）

> 文档状态：S8 研发设计定稿 v1.0 ｜ 分支：`s8`
> 关联索引：[赛季活动与奖励总表](./season-events/README.md) · [旧版构想参考](./season-events/mutation-brawl.md) · [复古像素高光设计](./s6-pixel-goal-replay-design.md)

---

## 1. 核心定位与体验目标

S6「绿茵牌局」偏构筑卡牌、S7「每日赛事预测」偏轻竞猜；**S8 主活动回归最纯粹的足球整活乐趣**——每一轮先亮出一项夸张但双边绝对公平的赛场变异规则（32 m/s 台风、零下冰面、无越位、超级大球门、80 分钟后一球顶两球……），玩家用同起跑线的偏科怪才队现场**「挑奇兵 + 改阵型 + 调战术」**钻规则空子，既可一键快算爽刷，也能开启 2D 实时观赛亲眼看离谱世界波，赛后直接用 **FC 像素高光播放器**回味名场面。

| 维度 | 设计定稿 |
|---|---|
| **解锁赛季** | 第 8 赛季（`MUTATION_BRAWL_MIN_SEASON = 8`）；S7 及之前完全隐藏，不剧透 |
| **开放节奏** | 每赛季 **3 期**正式乱斗，顺序解锁、随时开打、退出可续（不要求每日打卡） |
| **单期结构** | **8 支同总评队伍 × 4 轮不重复积分闯关**（第 1–3 轮单词条，第 4 轮双词条叠加狂欢） |
| **单期耗时** | 快算模式 **4–6 分钟**，实时 2D 观赛 + 像素回放 **8–12 分钟** |
| **隔离原则** | 完全独立于主俱乐部：不消耗主队体能/资金/球员，不计入工资帽、成就或正式生涯统计 |
| **旧季兼容** | S8 `featuredEventForSeason(8)` 切至 `mutation_brawl`，**S7 每日赛事预测随换季关闭**（S8 起不再开新期预测；已提交的 S7 预测单跨季结算不受影响）；S5 经典杯 / S6 牌局等历史未领彩书仍保留跨季补领 |

---

## 2. 核心玩法循环（一图看懂单期流程）

```mermaid
flowchart LR
    A["开期锁定种子\n3 选 1 荒诞流派队"] --> B["第 1 轮\n揭示词条① + 对手流派"]
    B --> C["整备 18 人阵容与战术\n(一键推荐 / 手动变阵)"]
    C --> D["2D 模拟 / 实时观赛\n结算积分 + 像素高光"]
    D --> E{"是否第 4 轮?"}
    E -- "否 (第 1–3 轮后)" --> F["先揭示下轮词条\n再 3 选 1 招募变异奇兵"]
    F --> C
    E -- "是 (4 轮完赛)" --> G["总分评定 D/C/B/A/S\n自动发放差额奖励与外观"]
```

### 关键爽点设计

1. **先看下轮词条，再挑奇兵外援**：第 1、2、3 轮赛后，系统先亮出下一轮的变异词条（第 4 轮同时亮双词条），再给出 3 名特化怪才让玩家挑 1 人替换板凳。且奇兵池保证**至少 1 名精准克制下轮词条**，玩家每轮都有明确的「读题→答题」正反馈。
2. **打满 4 轮积分制而非一轮游**：极端词条天然高波动，单败淘汰会因一次台风折射绝杀直接出局、错失后续乐趣；4 轮打满既能体验全部词条组合，也允许玩家在末轮靠双词条翻盘冲 A/S 档。
3. **赛前 3 秒决策**：每张词条卡用「一句话现象 + 一句话克制建议 + 本轮 +5 分高光赏金目标」呈现，并附带「一键适配战术」按钮（可一键切换，也可手动微调）。

---

## 3. 队伍与变异奇兵设计（绝对公平基底）

### 3.1 起跑线与 5 大荒诞流派队（每期随机抽 3 支供玩家 3 选 1）

- 所有参赛队（玩家 + 7 支 AI）统一为 **18 人（11 首发 + 7 替补，单场最多换 5 人）**，首发 11 人平均 CA 严格校准在 **`1050 ± 15`**，替补 7 人平均 CA **`960 ± 15`**，且每支队伍板凳固定自带 2–3 名风格互补的工具人，防止遇到克制词条直接坐牢。
- AI 对手同样从 5 大流派池确定性生成，**零隐藏 CA 加成**，并按相同轮次同步获得 1 名同档位奇兵补强。

| 流派 ID | 流派名称 | 极端属性画像 | 标志技能（金档） | 擅长词条 | 短板 |
|---|---|---|---|---|---|
| `sky_fortress` | **重塔空军流** | 中锋/中卫拉满身高(194+)、力量、头球，脚下速度偏慢 | 《倒钩》《鱼跃冲顶》《强力头槌》 | 超级大球门 / 笼式小场 / 暴雨 | 零下冰面 / 酷热烤炉 |
| `artillery` | **远射炮台流** | 前腰/中场/前锋射门与力量拉满，禁区配合一般 | 《超级远射》《重炮轰门》《外脚背》 | 重炮美学夜 / 台风登陆 / 超级大球门 | 笼式小场近身绞杀 |
| `lightning` | **闪电泥鳅流** | 全员极速、爆发、敏捷、盘带拉满，空战与身体吃亏 | 《高速盘带》《穿裆过人》《反越位》 | 法外狂徒 / 永动机紧逼 / 读秒双倍 | 暴雨泥潭 / 笼式肉搏 |
| `iron_press` | **铁血绞肉流** | 全员抢断、力量、耐力、侵略性极高，阵地创造力弱 | 《铁肺》《反抢猎犬》《飞铲大师》 | 笼式小场 / 酷热烤炉 / 永动机紧逼 | 超级大球门对轰 |
| `tiki_scalpel` | **手术刀传控流** | 传球、停球、视野、决断拉满，单兵身体对抗偏弱 | 《手术刀直塞》《一脚出球》《控场大师》 | 零下冰面 / 台风逆风 / 黄油手暴雨 | 法外狂徒大脚偷鸡 |

### 3.2 赛间「变异奇兵」池（12 名高记忆点怪才，CA ~1180）

每轮赛后 3 选 1（替换己方 1 名非主力替补，**1 名门将不可被替换为空门**），保证 3 人中至少 1 人带有与下轮词条匹配的 `synergyModifiers` 标签：

| 奇兵原型 | 位置 | 极端特化点 | 绝配词条 |
|---|---|---|---|
| **208cm 站桩空霸** | CF | 身高 208、头球/力量爆表 + 彩《强力头槌》 | 超级大球门 / 笼式小场 / 黄油手暴雨 |
| **35 米移动炮台** | AMF | 射门/力量极限 + 彩《超级远射》 | 重炮美学夜 / 台风登陆 / 超级大球门 |
| **越位线幽灵** | CF | 速度/加速/无球跑位拉满 + 彩《反越位》 | 法外狂徒 / 永动机紧逼 |
| **冰面华尔兹** | LWF | 停球/盘带/敏捷极限 + 彩《雪地适应》 | 零下冰面 / 台风登陆 |
| **门前补射狐狸** | SS | 预判/无球/机会主义拉满 + 彩《门前嗅觉》 | 黄油手暴雨 / 超级大球门 |
| **三肺永动翼卫** | RB/LB | 耐力/速度/传中拉满 + 彩《铁肺》 | 酷热烤炉 / 永动机紧逼 |
| **中圈屠夫后腰** | DMF | 抢断/力量/侵略拉满 + 彩《反抢猎犬》 | 笼式小场 / 法外狂徒 |
| **第 80 分钟杀手** | ST | 爆发/镇定/射门极限 + 彩《大心脏》 | 读秒双倍绝杀 / 酷热烤炉 |
| **雨夜章鱼门神** | GK | 扑救反应/手控/出击拉满 + 彩《稳健没收》 | 黄油手暴雨 / 重炮美学夜 / 超级大球门 |
| **长传制导节拍器** | CMF | 传球/视野/长传拉满 + 彩《长传制导》 | 法外狂徒 / 台风登陆 |
| **贴地斩边锋** | RWF | 射门/加速/盘带拉满 + 彩《低平爆射》 | 零下冰面 / 黄油手暴雨 |
| **全能救火队长** | CMF | 全属性均衡高档 + 彩《泥泞适应》 | 任意双词条混搭 |

---

## 4. 十大变异词条规格与底层参数映射

分为 **物理场地组（A/B，共 6 条）** 与 **规则计分组（C/D，共 4 条）**。所有词条**双边完全对称**，第 4 轮严格从「A/B 抽 1 条 + C/D 抽 1 条」正交叠加，杜绝互斥冲突。

### A/B 组：气象、物理与球场规格（6 条）

| ID | 词条名 | 底层精确覆盖参数 | 2D / 像素视觉表现 | 单场高光赏金（+5 分） |
|---|---|---|---|---|
| `typhoon` | **台风登陆** | `windSpeed = 32`（固定强纵风 `N` 或 `S`），`windAccel = 0.085`（绕过常规 24 m/s 上限），半场换边自动反转 | 场地强风流线粒子 + 顶部风向风速横幅 | 完成 ≥ 1 次禁区外远射破门或进 ≥ 3 球 |
| `ice_rink` | **零下冰面** | `surface = 'snow'`, `weather = 'snow'`, `groundDecelScale = 0.42`, `receptionScale = 0.86`, `playerStartScale = 0.88`, `injuryScale = 0` | 冰雪泛蓝球场配色 + 飘雪特效 | 本队全场射正 ≥ 8 次或进 ≥ 3 球 |
| `butterfingers_rain` | **黄油手暴雨** | `surface = 'mud'`, `weather = 'rain'`, `groundDecelScale = 1.45`, `keeperCatchDelta = -0.18`, `injuryScale = 0` | 倾盆暴雨特效 + 脱手解说提示 | 本队打进 ≥ 2 球（鼓励远射造补射） |
| `furnace_heat` | **酷热烤炉** | `temperature = 40`, `staminaDrainScale = 1.65`, `injuryScale = 0` | 热浪琥珀色调提示 + 体力警戒图标 | 替补登场球员贡献 ≥ 1 球或 1 助攻 |
| `giant_goal` | **超级大球门** | `PitchSpec`: `GOAL_HALF = 5.20`（原 `3.66`）, `GOAL_H = 2.95`（原 `2.44`） | 2D 球场门框与像素高光球门同步按比例拉宽拉高 | 本队单场打进 ≥ 4 球 |
| `cage_pitch` | **笼式高压小场** | `PitchSpec`: `L = 80`（原 `105`）, `W = 54`（原 `68`），`HL/HW/K` 按比例自动派生 | 2D 球场自动按 80×54 渲染紧凑比例 | 本队全场成功抢断 + 拦截 ≥ 18 次 |

### C/D 组：规则引擎与计分反转（4 条）

| ID | 词条名 | 底层精确覆盖参数 | 2D / 像素视觉表现 | 单场高光赏金（+5 分） |
|---|---|---|---|---|
| `no_offside` | **法外狂徒** | `PesRules`: `offside = false`, `penalties = false` | 赛前与顶栏标明「无越位 · 无点球」 | 本队完成 ≥ 2 次单刀/反击进球或胜出 |
| `infinite_stamina` | **永动机紧逼** | `PesRules`: `fatiguePerMeter = 0`（全场满体能） | 球员体能条全程高亮满格 | 全场跑动距离领先对手或高位打进 ≥ 2 球 |
| `long_shot_night` | **重炮美学夜** | `PesRules`: 远射距离衰减减半、远射决策阈值降低、`normalShotGoalBase` 上调 `+0.06`（仅限活动局） | 禁区外射门高亮「重炮」解说标签 | 打进 ≥ 1 记禁区外（≥ 18m）世界波 |
| `double_clutch` | **读秒双倍绝杀** | 常规时间第 **80 分钟及以后**（`clock >= duration * 80 / 90`）打入的每粒进球按 **2 球** 计入最终比分 | 第 80 分钟比分牌亮起金色 **`×2 绝杀时间`**，像素高光弹出 `×2` 角标 | 第 80 分钟后打进 ≥ 1 球（即 +2 计分） |

> **正交互斥防线**：`furnace_heat`（酷热耗体）与 `infinite_stamina`（永动机不耗体）语义对冲，第 4 轮组合生成器显式禁止二者同局出现；其余任意「A/B × C/D」共 `6 × 4 - 1 = 23` 种组合全部合法、零冲突！

---

## 5. 积分、分档与奖励体系（完全对齐总表）

### 5.1 单期 4 轮积分公式（总分范围 20–200）

- **胜平负分**：胜 **`+30`** / 平 **`+15`** / 负 **`+5`**（4 轮完赛保底 20 分）。
- **进攻鼓励分**：本队每打进 1 球 **`+3`**（含 `double_clutch` 绝杀 ×2 计分，单场封顶 **`+15`**）。
- **词条高光赏金**：单场达成该轮任意 1 条激活词条的高光目标额外 **`+5`**（第 4 轮双词条可各拿一次，单场封顶 `+10`）。

### 5.2 分档与累计补差奖励（每赛季只按最高档补差发一次）

| 评级 | 本期总分要求 | 累计金币 | 累计商店点数 | 当季新增权益 |
|---|---|---:|---:|---|
| **D 完赛** | `< 45`（打满 4 轮） | `20 万` | `50` | 本期纪念战报 |
| **C 入门** | `45–79` | `45 万` | `100` | 解锁主题球衣贴花：**狂乱电弧**（`kd_brawl_arc`） |
| **B 优秀** | `80–114` | `70 万` | `150` | 记 1 次彩书达标（本季累计 2 个 B 解锁彩书） |
| **A 大师** | `115–144` | `90 万` | `150` | 直接解锁当季彩书自选（二选一） |
| **S 巅峰** | `≥ 145`（或积分榜第 1 且 `≥ 135`） | `120 万` | `150` | 解锁彩书 + 永久称号：**混沌主宰**（`event_brawl_chaos_lord`） |

- **彩书二选一池**（每季最多领取 1 次）：**《超级远射》**（`lg_super_long_shot`）或 **《倒钩》**（`lg_bicycle`）；已有同技能低档书原地升彩；两本均已拥有彩档时折算 **`300` 商店点数**。
- **跨季补领**：若赛季结束时已有待选彩书资格未领，保留至 `unclaimedBooks` 允许跨季补领（与经典杯/轮抽杯一致）。

---

## 6. 数据模型与技术架构设计

### 6.1 核心模块拆分

1. **纯逻辑核心**：新增 `src/game/events/mutation-brawl.ts`
   - 负责：确定性种子派生、5 流派 18 人队生成、7 支 AI 队生成、4 轮词条抽取（含互斥校验）、赛间 3 选 1 奇兵生成、单轮 `PesEngine` 模拟（支持 `sim_round` 与 `live_start`）、双倍绝杀比分重算、高光赏金判定、4 轮积分结算与奖励补差。
   - **数据结构**（挂在 `game.seasonEvents.mutationBrawl` 与永久账本 `game.seasonEvents.brawlLedger`）：
     ```ts
     export const MUTATION_BRAWL_MIN_SEASON = 8
     export const MUTATION_BRAWL_PERIODS = 3
     export const MUTATION_BRAWL_ROUNDS = 4

     export type MutationModifierId =
       | 'typhoon' | 'ice_rink' | 'butterfingers_rain' | 'furnace_heat'
       | 'giant_goal' | 'cage_pitch'
       | 'no_offside' | 'infinite_stamina' | 'long_shot_night' | 'double_clutch'

     export type BrawlArchetypeId =
       | 'sky_fortress' | 'artillery' | 'lightning' | 'iron_press' | 'tiki_scalpel'

     export type BrawlPeriodPhase =
       | 'pick_archetype'   // 开期 3 选 1 流派队
       | 'pick_ringer'      // 赛间先看下轮词条，再 3 选 1 挑奇兵
       | 'prep'             // 调整 18 人首发/替补与战术，准备开球
       | 'live'             // 2D 实时观赛进行中（可选）
       | 'finished'         // 4 轮完赛，展示总榜与像素高光墙

     export interface MutationBrawlPeriod {
       periodIndex: 1 | 2 | 3
       seed: number
       phase: BrawlPeriodPhase
       round: 1 | 2 | 3 | 4
       /** 仅公开已解锁到当前阶段的词条，防客户端偷看未来轮次 */
       revealedModifiers: Record<number, MutationModifierId[]>
       archetypeChoices: Array<{ id: BrawlArchetypeId; name: string; summary: string; previewPlayers: Player[] }>
       chosenArchetype?: BrawlArchetypeId
       squad: Player[]            // 玩家独立 18 人名单
       lineup: Lineup             // 玩家当前活动阵容与战术
       ringerChoices?: Player[]   // 当前轮待选 3 名奇兵
       standings: Array<{ teamId: string; name: string; archetype: BrawlArchetypeId; pts: number; gf: number; ga: number; w: number; d: number; l: number }>
       roundHistory: Array<{
         round: number
         modifiers: MutationModifierId[]
         opponentId: string
         opponentName: string
         score: { home: number; away: number }
         rawScore: { home: number; away: number }
         doubleClutchGoals: { home: number; away: number }
         pointsEarned: { result: number; goals: number; bounty: number; total: number }
         bountyAchieved: string[]
         record?: MatchRecord     // 保留本场完整进球与像素高光所需片段
       }>
       totalScore: number
       grade?: 'D' | 'C' | 'B' | 'A' | 'S'
     }
     ```

2. **引擎最小侵入改造（确保常规联赛/杯赛 0 漂移）**
   - **`src/game/match/environment.ts`**：在 `MatchEnvironment` 新增可选字段 `brawlOverrides?: Partial<MatchEnvironmentPhysics>`。仅当 `brawlOverrides` 存在时才绕过 `windSpeed <= 24` 钳位并覆写对应物理倍率；普通比赛 `brawlOverrides === undefined` 时走原路径逐位不变。
   - **`src/game/pes/spec.ts` & `src/game/pes/sim.ts` & `src/game/pes/engine.ts`**：
     - `PesEngineOptions` 新增可选 `pitchSpecOverrides?: Partial<Pick<PitchSpec, 'L' | 'W' | 'GOAL_HALF' | 'GOAL_H'>>` 与 `rulesOverrides?: Partial<PesRules>`（包含可选 `longShotBoost?: boolean`）。
     - `derivePitchSpec(overrides)` 自动重算 `HL = L / 2`、`HW = W / 2`、`K = L / 105` 等派生几何尺寸，确保 80×54 笼式小场下所有战术站位与禁区比例自然适配。
     - `MatchState` 透传 `pitchSpec`（可选），2D 画布（`src/ui/pitch.ts`）读取实际 `GOAL_HALF` / `L` / `W` 渲染大球门与紧凑小场；缺省时沿用标准尺寸。
   - **`src/game/pixel/replay.ts`**：支持读取 `goalDetails[].doubleWeight` 与球门宽度倍率，在「超级大球门」与「读秒双倍绝杀」高光中呈现对应视觉效果。

3. **联机权威性与防作弊（`server/app.ts`）**
   - 所有乱斗动作走 `/api/season-event`（复用 `season_event_action` 统一入口）：
     - `brawl_start_period`（开启新一期并锁定种子）
     - `brawl_choose_archetype`（3 选 1 流派队）
     - `brawl_pick_ringer`（3 选 1 奇兵并指定替换掉的板凳球员 ID）
     - `brawl_set_lineup`（调整 18 人首发/替补/阵型/战术风格/指令，或传 `autoRecommend: true` 一键适配本轮词条）
     - `brawl_sim_round`（服务端直接模拟本轮并推进积分榜与下轮词条/奇兵）
     - `brawl_live_start`（开启本轮 2D 实时比赛，支持 `advance_match` / `match_shout` / `play_match` 完赛后自动写回乱斗进度）
     - `brawl_abandon_period`（显式放弃当前未完赛期次，保留已消耗期次资格）
     - `brawl_claim_book`（达标后自选 `lg_super_long_shot` / `lg_bicycle` 彩书或自动全拥有折算 300 点）
   - **防剧透与防 SL**：未到达的轮次词条与未来奇兵由服务端种子现算，**绝不下发到客户端状态**；客户端提交动作带 `periodIndex + round`，幂等防重；奖励结算在服务端单事务内完成差额计算并写入永久账本。

4. **Agent API & MCP 同步**
   - 复用 `season_event_action`（无需新增顶层工具，自动保持 MCP 100% 对齐），在 `state.seasonEvents.mutationBrawl` 中公开当期进度、当轮词条描述与推荐克制建议、18 人名单、待选流派/奇兵、积分榜与可领彩书状态，并同步更新 `docs/agent-api.md` 与 `mcp/server.ts` 描述。

---

## 7. 前端界面设计（`src/ui/screens/events.ts`）

沿用 S6/S7 卡片美学（暗色质感 + 霓虹点缀 + 清晰层次）：
1. **顶部活动横幅**：显示「第 X / 3 期」「本季最高档与已到账奖励」「距离下一档 / 彩书解锁还差多少分」与「查看全部奖励」弹窗。
2. **开局流派选队页**：3 张大卡片并排展示流派图标、核心标签、擅长/克制词条、3 名代表球星与「选这支队出战」按钮。
3. **轮次整备页（核心主屏）**：
   - **巨幅变异词条卡**（第 4 轮并排双卡）：醒目标注词条名、一句现象、一句克制建议、本轮 `+5 分` 高光赏金目标；
   - **对手流派预告卡**：展示本轮 AI 对手流派、阵型与头牌球员；
   - **精简 18 人布阵面板**：支持一键「按词条推荐布阵」、切换阵型/战术风格、点击互换首发与替补；
   - **双开球按钮**：「实时观赛（2D）」与「快速结算本轮」。
4. **赛后结算与像素高光页**：展示比分（含双倍绝杀折算拆解）、积分构成（胜负 + 进球 + 赏金）、8 队实时积分榜、以及本场进球/神扑的 **FC 像素高光一键播放按钮**；随后直接弹出「下轮词条预告 + 奇兵 3 选 1」。

---

## 8. 分阶段落地排期与验收清单

### 实施阶段
- **阶段 1（引擎变异能力底座）**：`environment.ts` `brawlOverrides` + `pes/spec.ts` `derivePitchSpec` + `pes/sim.ts` 远射/永动/无越位/大球门/小场接入 + 引擎单测验证肉眼级物理差异与常规比赛 0 漂移。
- **阶段 2（大乱斗核心逻辑与奖励账本）**：`src/game/events/mutation-brawl.ts` + `club-cosmetics.ts` 新增贴花/称号 + `season-events.ts` 切入 S8 活动路由 + 单机/服务端权威接口与防作弊测试。
- **阶段 3（UI、2D/像素联动、Agent API & 验收）**：`events.ts` 完整界面 + `pitch.ts` / `replay.ts` 大球门与双倍绝杀视觉 + `server/agent.ts` / `docs/agent-api.md` 同步 + 端到端测试与 `npm run build:safe`。

### 必过验收项
- [ ] S1–S7 所有常规比赛与已有活动在引入 `brawlOverrides` / `pitchSpecOverrides` 后逐位零变化。
- [ ] `typhoon`（32 m/s 狂风）、`ice_rink`（低摩擦滑行）、`giant_goal`（大球门高比分）、`no_offside`（0 越位）、`infinite_stamina`（终场 100% 满体）、`double_clutch`（80'+ 进球 ×2）全部通过实跑自动化断言验证。
- [ ] 第 4 轮双词条绝不同时出现 `furnace_heat + infinite_stamina` 或同组冲突词条。
- [ ] 主俱乐部余额、阵容体能/伤病/身价/生涯统计在一期乱斗前后除活动奖励外完全不变。
- [ ] 奖励补差验收：覆盖 `D → C → B`、`B → B` 解锁彩书、`A/S` 直接解锁、双书全拥有折算 `300` 点、重复提交/断线恢复/跨季补领。
