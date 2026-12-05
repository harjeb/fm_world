# S5 正式比赛天气与场地规则（内部）

> 适用范围：S5 起的正式联赛、俱乐部赛季杯赛、经典国家队杯。
> 不在范围：S1–S4、友谊赛、巅峰之路·无尽之路、现有 3D 点球活动。
> 物理与效果边界复用 `src/game/match/environment.ts`，排期逻辑在
> `src/game/match/official-environment.ts`。

## 1. 赛季与异常配额

季节按联赛赛程进度划分，不绑定现实月份：

| 季节 | 联赛轮次 | 异常轮次 |
| --- | --- | --- |
| 春 | 1–10 | 3 |
| 夏 | 11–19 | 3 |
| 秋 | 20–29 | 3 |
| 冬 | 30–38 | 4 |

- 每赛区每赛季固定 38 轮、13 轮异常。同一赛区同一轮的所有比赛共用完全相同的
  天气、场地、风速和风向；不同赛区各自生成。
- 标准环境 = 晴天 + 标准草皮 + 无风。天气、场地或风任一项非标准即为异常；
  同轮既下雨又泥泞只计一次。
- 常规异常轮使用 4/6/8 m/s 风档。每赛区每赛季从 13 轮中安排 1–2 轮 11 m/s
  最高风档，计入原配额；优先夏末/秋季，两轮不相邻，只配晴天 + 标准草皮。
- 季节组合池：
  - 春：降雨 + 标准草皮为主，少量雨后泥地；
  - 夏：阵雨、晴天有风，少量沙地/扬沙；
  - 秋：晴天有风为主，少量降雨；
  - 冬：降雪或积雪场地，与标准草皮穿插。
- 最高风档不叠加雨雪、泥地或沙地；杯赛不使用最高风档。
- 排期不因球队、排名、胜负、玩家在线状态改变。

## 2. 俱乐部赛季杯赛

- 按赛事计划中的“档位”（一轮或一回合）排期，目标约三分之一异常；档位数量
  与实际参赛球队数无关。
- 只有 1–2 个档位的赛事保持标准；决赛保持标准；双回合淘汰赛首版两个回合都
  保持标准。合适档位不足时宁可少排，不强凑配额。
- 同一杯赛同一档位所有比赛共用环境；跨赛区对阵使用赛事环境，不取主队所在赛区
  当轮环境。
- 季节按原计划开球时间落在联赛的哪一段选择，不从杯赛第一轮重新算春天。
- 环境在杯赛计划生成时写入 `cup.environments`（与 `cup.dates` 下标对齐），
  因此签表球队尚未确定时也能先公布；改期只改 `dates/kickoffAt`，不重抽。

## 3. 经典国家队杯

- 固定 7 轮，其中 2 轮异常，决赛（第 7 轮）标准。
- 同一轮所有分桌共用同一环境；种子只包含世界种子、赛季号、赛事、档位序号和
  排期版本，不含分桌 ID、对阵或玩家信息。
- 首轮环境在报名截止前即可见；第 3 天北京时间 12:00 报名截止、公布对阵并锁定
  首轮阵容，12:30 首轮开球。本轮改动不触碰这些时点，也不新增锁阵后的调整窗口。
- 环境写入 `ClassicCup.roundEnvironments`，旧杯赛缺省 = 标准环境。

## 4. 确定性种子与持久化

- 排期版本：`OFFICIAL_ENVIRONMENT_SCHEDULE_VERSION = 1`；规则或种子变化时递增。
- 联赛：`世界种子 + 赛季号 + "league" + 赛区 ID + 排期版本` 派生 PCG32，
  再按季节抽取异常轮、风档与组合。单机无世界存档使用 `game.seed + 赛季号 +
  divisionId ?? "local"`。
- 杯赛：`世界种子 + 赛季号 + "season-cup" + 杯赛 ID + 排期版本`。
- 经典杯：`世界种子 + 赛季号 + "classic-cup" + 排期版本`。
- 不使用系统时间、请求顺序或比赛引擎 RNG 排天气。生成后保存完整快照：
  - `SeasonState.environmentPlan`（含 `scheduleVersion`）
  - `SeasonCup.environments` / `SeasonCup.environmentVersion` / `SeasonCupRound.environment`
  - `ClassicCup.roundEnvironments` / `ClassicCup.environmentVersion`
- 改期、补算、重连、重启都读取已保存快照；不回溯给已赛/已锁定旧比赛回填天气。

## 5. 链路

服务端权威：

```
SeasonState.environmentPlan / SeasonCup.environments / ClassicCup.roundEnvironments
  → MatchScheduler / classic-cup-scheduler
  → MatchJob.environment（锁阵快照）
  → computeMatchJobWithTrace
  → PesEngine / MatchEngine（options.environment）
  → MatchState.environment
  → MatchRecord.environment（战报/回放）
```

单机与离线：

```
game.season.environmentPlan / cup.roundEnvironments
  → MatchContext.environment
  → startLeagueMatch / simulateFixture / simulateAIFixturesInRound
  → buildMatchEngineForGame / simulateAIvsAIState
  → createMatchRecord → MatchRecord.environment
```

联机直播在 `server/app.ts` 的 `liveMatchFor` / `classicLiveMatchFor` 构造
`MatchContext` 时一并带 `live.input.environment`。AI 对 AI、自动结算、离线补算、
赛中重算和 2D 回放都读取同一份快照。

旧数据：没有 `environment` 字段的旧存档、旧任务、旧战报与旧回放继续走标准环境
（`matchEnvironmentPhysics(undefined)` 全中性），标准场随机序列不变。

## 6. 物理边界与展示

只沿用 PvE 已有边界：

- 风影响高传/传中落点（抽象引擎只对空中球；PES 射门不受风）；
- 场地影响地滚球减速、起步/转向；
- 天气影响接球可控距离与雨天门将抱球；
- 不新增射门、常规点球或点球大战风偏，不叠加永久属性惩罚；
- 场地适应技能仍按金色 30%、彩色 45% 抵消起步惩罚，只应用一次。

换边：

- 抽象引擎坐标系始终让主队攻向 +x，下半场/加时上半场反转风向量，世界风向不变；
- PES 使用球场世界坐标，换边只反转球队进攻方向，风向量不改；
- UI 的风向文案按世界方向写「风从哪里来」和「球往哪里偏」，不随主客或换边改变。

展示位置：赛季页我的赛程/轮次赛程、赛季杯赛轮次与对阵、经典杯七轮时间表与
对阵、比赛 HUD、战报详情；提示只描述既有物理边界。

## 7. 验证

```bash
# 类型检查（单核）
taskset -c 0 npx tsc --noEmit

# 新增排期/链路/物理测试
npx vitest run tests/official-environment.test.ts

# 既有 PvE 环境回归（风偏、换边、射门不受风、场地适应）
npx vitest run tests/peak-environment.test.ts tests/peak-environment-effects.test.ts

# 经典杯与赛季杯回归
npx vitest run tests/classic-cup.test.ts tests/classic-cup-fairness.test.ts \
  tests/classic-cup-ui.test.ts tests/classic-cup-online.test.ts \
  tests/classic-cup-rewards.test.ts tests/classic-cup-rewards-online.test.ts \
  tests/season-cups.test.ts tests/season-cup-scheduler.test.ts tests/cross-cup-format.test.ts

# 平衡对照（固定阵容 + 主客互换；单列最高风档）
taskset -c 0 env ENV_BALANCE_SEEDS=220 npx tsx scripts/official-environment-balance.ts
```

当前对照结果（种子 2026，固定阵容，每组 440 场主客互换）：

| 组别 | 场次 | 进球/场 | xG/场 | 传球成功率 | 门将脱手率 | 主胜 | 平 | 客胜 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 标准场 | 440 | 3.71 | 3.74 | 74.8% | 20.6% | 35.9% | 42.3% | 21.8% |
| 常规异常场（4 组） | 1760 | 3.85 | 3.81 | 74.8% | 20.6% | 37.9% | 39.4% | 22.7% |
| 最高风档 11m/s | 440 | 3.78 | 3.81 | 74.7% | 21.2% | 40.9% | 38.4% | 20.7% |

结论：机制与链路已通过；单一阵容/种子的方向性对照未见明显偏移，但主胜与
平局分布仍有百分之几的波动，不能替代多阵容、多赛季的平衡验收。

## 8. 已知未覆盖

- 单机其他赛区的抽象比分（`simulateOtherDivisions`/`abstractScore`）不跑比赛引擎，
  只保存环境快照供赛程展示，没有物理通道。
- 旧版挑战杯（`cup-run.ts`）与轮抽活动不在本次正式赛环境范围。
- 未做浏览器端 UI 截图回归；本轮以类型检查、单元/集成测试和模拟对照验证。
