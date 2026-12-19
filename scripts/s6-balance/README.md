# scripts/s6-balance — S6 双引擎平衡性测试核心 API

默认比较正式联赛路径的 PES 和 FAST v2。`--candidate-v1` 选择第一轮 W，`--candidate-v2` 选择第二轮 E7，`--candidate-v3` 选择第三轮 R3，`--candidate-v4` 选择第四轮 R4，`--candidate` 选择第五轮 R5，五者互斥，**不修改线上默认值**。同一套脚本可以先跑少量场次，再补齐同版本、同种子的更多场次。详见[第一轮记录](../../docs/S6-快算引擎平衡校准报告.md)、[第二轮复核](../../docs/S6-快算二轮校准复核.md)、[第三轮复核](../../docs/S6-快算三轮校准复核.md)、[第四轮复核](../../docs/S6-快算四轮校准复核.md)和[第五轮复核](../../docs/S6-快算五轮校准复核.md)。

### FAST calibration

Use a fresh output directory for each version and seed. The candidate runner validates the raw source fingerprint, only aggregates complete pairs and estimates paired deltas per seed, retaining both legs. The standard run keeps the original per-leg analysis. Additional opt-in mirror fixtures: `world-04`, `world-08`, `world-12`.

- `compare-fast.ts` 在同场景、同种子、相同换边条件下交替跑两版 FAST，默认比较正式版和 R5，加 `--previous` 则比较 R4 和 R5。只写标准输出，逐行 JSON。计时只含 `simulate()`，不含构造、I/O 和比赛记录生成。它不运行 PES。
- `probeFlow(fixture, seed, engine, candidate = false)` 只用于同步诊断，同一个 JS 上下文内不要并发调用。控球段为同一方连续的传球、射门结算序列，非官方控球时间；详细限制见 `flow.limits`。


本目录是 S6 赛季双引擎（**PesEngine 直播/真人引擎** vs **`rulesVersion: 2` 快速模拟 MatchEngine**）平衡性测试的公共底座。
它只做三件事：**构造与正式赛一致的比赛输入**、**用两套引擎真实跑这场比赛**、**把引擎实际暴露的统计采集下来**。
不修改任何平衡参数，`src/game/**` 与 `server/**` 一律只读。

> 结果描述的分支：`feat/s6-next-season` 的 **HEAD `ea2999a`**。
> 已知缺口：父仓库当时还有 **24 个未提交修改**（`match/engine.ts`、`resolution.ts`、`highlight-3d.ts` 等），
> git worktree 看不到这些改动，因此它们**没有**进入本次任何数字。报告 §1 会重复这条限制。

---

## 1. 快速开始

```bash
# 依赖（worktree 里没有 node_modules 时）
npm ci --ignore-scripts

# 冒烟：4 对 = 每引擎 8 场
npx tsx scripts/s6-engine-balance.ts --stage 1 --only mirror65 --pairs 4 --workers 1

# 正式：stage 1 = 每个场景 50 对（每引擎 100 场）；stage 2 = 核心场景 500 对（每引擎 1000 场）
npx tsx scripts/s6-engine-balance.ts --stage 1
npx tsx scripts/s6-engine-balance.ts --stage 2

# 断点续跑（默认开启）：重复执行同一条命令只会补未完成的 (scenario, pair)
npx tsx scripts/s6-engine-balance.ts --stage 2 --resume

# 只重算聚合 / 生成可提交的数据摘要（不跑仿真）
npx tsx scripts/s6-engine-balance.ts --stage 2 --summarize --digest scripts/s6-balance/RESULTS.md

# 确定性校验：忽略已有原始记录重跑同一批种子，比较两次 summary.json 的 dataHash
npx tsx scripts/s6-engine-balance.ts --stage 1 --only mirror65 --pairs 5 --workers 1 --ignore-raw
```

参数：`--seed <int>`（默认 `20261218`）、`--stage 1|2`、`--resume`（默认行为）、`--ignore-raw`、
`--workers <n>`（默认 `min(4, 逻辑 CPU/2)`，上限 `min(6, CPU/2)`）、`--only a,b`、`--pairs <n>`、
`--out <dir>` 或 `--out=<dir>`、`--summarize`（只重算聚合、不跑仿真）、`--digest <file>`（生成可提交的数据摘要）。

`--only` 子集跑进默认输出目录时，聚合结果写到 `summary-partial-<stage>-<only>.json`（不会覆盖完整
`summary.json`）；要写标准文件名请显式 `--out <dir>` 或加 `--allow-partial`。

输出全部落在 `scripts/s6-balance/out/`（**已加入 .gitignore，大文件不入库**）：

| 文件 | 内容 |
|---|---|
| `raw/part-*.jsonl` | 逐场原始记录（断点续跑依据） |
| `matches.csv` | 逐场明细（比分、控球、射门、xG、门将、评分、体力、技能、未采集标记） |
| `summary.json` | 聚合结果：95% CI、换边对统计、比分分布、双引擎差值（p + Holm 修正）、§九 判定、`dataHash` |
| `summary.csv` / `deltas.csv` | 报告直接引用的表格 |

---

## 2. 与 `server/match-job.ts` 的对齐关系

`server/match-job.ts:computeMatchJobWithTrace` 对正式联赛的两条分支：

| 分支 | 条件 | 构造 |
|---|---|---|
| PES（直播/真人） | `hasHumanParticipant(job)` | `new PesEngine({ seed, environment, home, away, knockout, extraTimeVersion, durationSeconds: LOGIC_MATCH_SECONDS, offside: true })`（match-job.ts:186-190） |
| 快速模拟 | 纯 AI 对 AI | `new MatchEngine({ seed, environment, home, away, knockout, durationSeconds, offside: true, recordPlayback: false, rulesVersion: 2, keeperOnTargetXg: true, homeAtmosphereScale: 0.5, rebalanceV2: true, normalShotGoalBase: 0.28 })`（match-job.ts:191-196） |

`scripts/s6-balance/core.ts` 的两条入口逐字段复刻上表（联赛：`knockout=false`、越位开、`durationSeconds=900`），
并在开球前执行与正式赛相同的 `prepareMatchInjuries(state, injuries, kickoffAt)`（夹具无历史伤停 → 空表）。
唯一附加项是 PES 的 `metrics: true` 战术实验埋点：只观察、不改决策、不消耗随机数
（同种子 metrics on/off 已验证比分、球队统计、球员统计逐位一致）。

球队输入统一来自 `teamInputFromLineup`（正式赛 `teamInputFromAI` 内部同样走它），
因此阵容、职责、位置熟练度、战术指令、技能、年龄、体能、默契、设施字段都与正式赛同源。

---

## 3. 核心 API

### 3.1 夹具（`scripts/s6-balance/fixtures.ts`）

```ts
import { buildFixture, loadBaseSquad, swapFixture, AWAY_ID_PREFIX } from './s6-balance/fixtures.ts'

const fixture = buildFixture({
  squad: 'mirror65',            // 'mirror65' | 'world'，缺省 mirror65
  season: 6,                    // 缺省 6（S6 才启用位置综合体 / 温度）
  environment,                  // 缺省 STANDARD_MATCH_ENVIRONMENT（风/场地/天气/温度可覆盖）
  home: { id: 'A', name: 'A' },
  away: { id: 'B', name: 'B', attrScale: 0.9 },   // 实力差距：B 队全队属性 ×0.9
})
```

`TeamSpec` 支持的变量（全部是「单变量实验」可用的旋钮）：

| 字段 | 作用 |
|---|---|
| `attrScale` | 全队 18+4 项属性存档值倍率（按 `attrLimit` 裁剪）；实力差距实验用 |
| `age` / `condition` | 统一年龄 / 体能（正式赛用锁定阵容真实值） |
| `formationId` / `lineup` | 换阵型（自动补位）或直接给完整 `Lineup` |
| `tactics` | 五项旧战术覆盖（attack/passing/tempo/line/press） |
| `instructions` + `tacticalStyle` | 十二项新战术指令（给了才走新战术引擎分支） |
| `matchPlan` | 赛前比赛计划 |
| `skills` / `addSkills` / `removeSkills` / `skillTiers` | 技能集合与品阶（`silver`/`gold`/`rainbow`） |
| `traitId` | 特性（全员统一设置） |
| `chemistry.score` / `chemistry.scores` / `chemistry.bonds` | 默契值（0–100）与双人羁绊（`effectId`、`tier`、`pct`） |
| `facilities.stadiumStage` / `tacticsStage` / `weatherStage` / `weatherHomeAdvantage` / `positionComplex` | 球场 / 战术室 / 全天候训练基地 / S6 位置综合体（1–25、0–20） |
| `autoSubs` | 自定义换人计划（球员 ID 用基础名单 ID，客队会自动加前缀） |

约定：

- **每场比赛独立初始状态**：`buildFixture` 每次 `structuredClone` 名单并重新生成 `MatchTeamInput`；
  `runPes` / `runFast` 再克隆一次，所以「同一 fixture 跑两次」「两个引擎跑同一 fixture」不会共享可变状态。
- **主客队球员 ID 唯一**：镜像夹具两侧来自同一份名单，客队球员 `id`/`seedId` 统一加 `a:` 前缀
  （`AWAY_ID_PREFIX`），与正式赛「两队来自不同俱乐部」一致，避免 `sourceId`/`personKey` 在两侧重复
  （重复会让按人索引的伤病/技能/统计互相串台；12 场对照未发现方向性偏差，但口径本身不合法）。
  因此：`chemistry` / `autoSubs` 里用**基础名单 ID**，客队侧会自动映射。
- `mirror65`：18 项外场 / 4 项门将属性精确等于 **65 比赛评分**，清空技能/特性/球风，年龄 25、体能 100，
  对应 `docs/match-engine-attribute-skill-rebalance-plan.md §4.2` 的镜像队口径；阵容沿用俱乐部保存首发。
- `world`：夹具世界种子 **2024** 的玩家俱乐部真实阵容（真实属性/技能/年龄/体能）。

### 3.2 引擎调用（`scripts/s6-balance/core.ts`）

```ts
import { runPes, runFast, playOne, playBoth, toMatchRow, type MatchRow } from './s6-balance/core.ts'

const played = runPes(fixture, seed)     // PesGame(metrics:true) + PesEngine.simulate()
const played2 = runFast(fixture, seed)   // MatchEngine(rulesVersion:2, ...)
// played.state / played.record（createMatchRecord 产出的完整战报）/ played.metrics（仅 PES）

const row: MatchRow = playOne(fixture, 'scenario', pair, leg, seed, 'pes')
const [pesRow, fastRow] = playBoth(fixture, 'scenario', pair, leg, seed)
```

`MatchRow`（逐场记录）字段：

- `score`、`stats.{home,away}`：`MatchTeamStats` 展开 + `passAccuracy`（无传球为 `null`）
- `gk.{home,away}`：扑救 / 抱稳 / 托出底线 / 没抱稳 / claims / 失球 / `xgConceded` / 评分 / `holdRate`
- `player`：门将评分、外场评分（≥45 分钟）、打满全场外场球员期末体力
- `skillTriggers`：每个技能的条件次数 / 实际应用次数 / 携带人数 / 携带分钟（来自 `record.skillStats`）
- `events`、`failureReasons`
- `extended.{home,away}`：PES `metrics.ts` 的 PL / CF / W / DW / DL / HLR / EF / 压迫帧 / 决策间隔 / 期末体力
  （`extended.staminaEndOutfield` 是 PesPlayer 的 0–1 比例；`player.staminaEndOutfield` 是
  `PlayerMatchStats.staminaLeft` 的 0–100 口径；没有 `instructions` 的比赛 `pressRate`/`pressAssignmentsPerMinute` 为 null）
- `uncollected`：**该引擎没有采集到的指标名**（快速引擎为 `extended.*`）。报告里必须写 UNTESTED，不能当 0。

### 3.3 统计（`scripts/s6-balance/stats.ts`）

```ts
import { summarizeScenarioEngine, dualEngineDeltas, absoluteChecks, meanCI, holmBonferroni, dataHash } from './s6-balance/stats.ts'
```

- `meanCI`：连续指标的 95% Student-t 区间；换边对指标先按 `(pair)` 平均再进 CI。
- `wilsonPct`：胜/平/负这类**饱和比例**用 Wilson 区间（100% 不会给出 [100,100] 或上沿 100.4 这种越界值）。
- `dualEngineDeltas`：同 `(scenario, pair, leg)` 配对求 `PES − fast`，给 `n / mean / 95% CI / p / Holm 修正 p`，
  并按 §九 容差判定 `withinTolerance`。
- `absoluteChecks`：按 `docs/match-engine-attribute-skill-rebalance-plan.md §4.2` 的绝对目标
  （总进球 2.8–3.6、射门 18–30、射正 8–14、主客胜率差 ±5pp）逐场景判定（区间整体落入才算 PASS）。

> 仓库里没有独立的「§九 数值表」文档。已确认并采用的 §九 阈值为 **|Δ场均总进球| ≤ 0.20**、
> **射门相对差 ≤ 15%**（由 coordinator 从原目标文档转述，写进 `METRICS[].tolerance` / `relativeTolerance`）；
> 其余指标的容差是**本测试提出的双引擎一致性容差**（理由写在各条 `toleranceNote` 里，报告会标注为提议）。
> 绝对目标沿用 `docs/match-engine-attribute-skill-rebalance-plan.md §4.2`。

---

## 4. 场景与样本量

| 场景 | 球队 | stage 1 | stage 2 |
|---|---|---|---|
| `mirror65` | 65 比赛评分镜像、无球场加成 | 50 对 = 100 场/引擎 | 500 对 = 1000 场/引擎（stage 2 只扩这个场景） |
| `world` | 真实阵容镜像 | 50 对 = 100 场/引擎 | 100 对 = 200 场/引擎（不再扩样） |
| `gap-0.70 … gap-1.50`（10 档） | A 队基准，B 队属性 ×倍率 | 50 对 = 100 场/引擎 | 50 对（与 stage 1 相同） |

每「对」= 同一颗种子 + 主客场互换（leg 0 = A 主场，leg 1 = A 客场）× 两套引擎 = 4 场。
种子：`seedFor(seedBase, scenario, pair) = fnv1a(seedBase:scenario:pair) % 2^31-1`，固定且可复现；
同一对的两条腿共用一颗种子，换边只换方向不换随机序列。

强度差距的 10 档：`0.70 / 0.80 / 0.90 / 0.95 / 1.00 / 1.05 / 1.10 / 1.20 / 1.30 / 1.50`。

---

## 5. §六 / §七 专项如何接入

`worker-systems` 在自己的 `matrices.ts` / `s6-systems.ts` 里只 import 本目录，不改这里：

```ts
import { buildFixture, loadBaseSquad } from './s6-balance/fixtures.ts'
import { playBoth, type MatchRow } from './s6-balance/core.ts'
import { meanCI, dataHash } from './s6-balance/stats.ts'

const fixture = buildFixture({
  squad: 'mirror65',
  home: { id: 'A', name: 'A', formationId: '4-3-3', instructions: INSTRUCTIONS_A, tacticalStyle: 'possession' },
  away: { id: 'B', name: 'B', formationId: '4-4-2', instructions: INSTRUCTIONS_B, tacticalStyle: 'counter' },
  environment: weatherFixture,          // S6 天气/温度
})
const [pesRow, fastRow] = playBoth(fixture, 'formation-4-3-3-vs-4-4-2', pair, leg, seed)
```

- 阵型：`formationId` 取自 `src/game/data/formations.ts`；
- 战术风格/指令：`instructions` 用 `src/game/pes/tactics.ts` 的 `STYLE_LIST` / `cloneInstructions`；
- 技能：`skills: ['…']`、`skillTiers: { …: 'gold' }`；触发次数看 `row.skillTriggers`；
- 默契：`chemistry: { score: 100, bonds: [{ a, b, effectId: 'through_feed', tier: 3 }] }`；
- 位置综合体：`facilities: { positionComplex: { st: 20, cb: 0, cm: 5, w: 10, gk: 15 } }`；
- 天气/设施：`environment` + `facilities.weatherStage/weatherHomeAdvantage`。

需要「未采集」的指标时，读 `row.uncollected`，不要用 0 填充。

---

## 6. 复现与验收

```bash
# 1) 同种子两次 → dataHash 必须一致
npx tsx scripts/s6-engine-balance.ts --stage 1 --only mirror65 --pairs 20 --workers 1
grep dataHash scripts/s6-balance/out/summary.json
npx tsx scripts/s6-engine-balance.ts --stage 1 --only mirror65 --pairs 20 --workers 1 --ignore-raw
grep dataHash scripts/s6-balance/out/summary.json

# 2) 正式赛引擎参数未改动
git diff --stat ea2999a -- src/game server scripts | cat
```

- 单场成本（本机，12 逻辑核）：PES ≈ 2.6–3.0 s、快速引擎 ≈ 0.2 s，一对 4 场 ≈ 3 s（单进程）；
  `--workers 4` 时约 1.2–1.4 对/s。
- CPU 预算遵循 `AGENTS.md`：默认 worker 数 = `min(4, 逻辑 CPU/2)`；显式 `--workers` 最多 6（仍是逻辑 CPU 的一半），类型检查串行。
- 原始数据、`summary.json`、CSV 全部在未跟踪的 `scripts/s6-balance/out/`，不会进 Git。

## 7. 已知限制

1. 结果只对应 `ea2999a`（父仓库 24 个未提交修改不在 worktree 里，见文件头）。
2. `mirror65` 是「65 比赛评分」而非同 CA 重分配；真实 CA 分层见 `world` 场景。
3. `gap-*` 只跑 stage 1 的 50 对（100 场/引擎），样本量比核心场景小，CI 更宽。
4. 快速引擎没有 PES 的物理埋点（PL/CF/W/DL/HLR/EF/压迫/决策间隔），这些指标标 UNTESTED，不写 0。

8. `RESULTS.md` 的可复现性：stage 2 首次运行时有 9 对 mirror65 来自早期工作区（客队 ID 尚未加 `a:` 前缀），
   已用与 `98d8cdf` 相同的代码重跑替换；另抽 20 对 mirror65 + 3 对 world 从零重跑，92 条逐场记录与存档逐字节一致。
   PES 的 `extended.pressAssignmentsPerMinute` 在无 `instructions` 的比赛里按当前 `core.ts` 归一为 `null`。
   `dataHash` 只对「同一批原始记录集合」有意义；跨运行的确定性请比较同规模子集的 hash（见 §6）。
9. 同一 `--out` 目录不支持并发跑批（没有文件锁）：stage 1 曾被并发启动两次，产生 2364 条**逐字节相同**的重复记录，
   已按 `(scenario, pair, leg, engine)` 去重；重复行不影响聚合，但会让 CPU 超预算，跑批前请确认没有另一个实例在同一目录运行。
