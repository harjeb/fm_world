# S6 双引擎平衡性测试 · 审计发现（worker-systems A 系列 + worker-report B 系列）

> 范围：只审计「与 §六/§七 实验直接相关、且能给出 file:line + 复现方式」的链路。
> 未审计的部分明确列在文末，不当作已审计。
> 基线提交：`ea2999a`（父仓库 24 个未提交修改不在 worktree 里，见报告 §1）。
> 复现种子：`--seed=20261218`；实验命令见 `docs/S6-双引擎平衡性测试报告.md` §13。

## A1（P1）两翼馆体力减免在 PES 里条件永远为假，快速引擎里没有实现

- 位置：`src/game/pes/sim.ts:4865`
  ```ts
  const wLv = p.role === 'W' ? (this.teams[p.ti].positionComplex?.w ?? 0) : 0
  const complexStam = wLv >= 20 ? 0.93 : wLv >= 10 ? 0.96 : 1
  ```
- 实际角色 id 是 `w_winger / w_back / w_cover_back / w_wingback / w_inside / w_support`（`src/game/types.ts:57-62`），
  `'W'` 是 `Position` 不是 `RoleId`；实测 4-3-3 首发边路球员 `role = 'w_inside'`（探针打印见报告 §13）。
  → `p.role === 'W'` 永远为 false，`complexStam` 恒为 1。
- 另一条链路：`src/game/position-complex.ts:454` 的 `wStaminaScale`（Lv10 0.96 / Lv20 0.93）在 `src/game` 里
  （排除 `position-complex.ts` 自身与测试）被引用 **0 次** → 快速引擎没有 W 位耗体减免。
- 触发条件：任意一场有 `positionComplex.w ≥ 10` 的正式赛。
- 实际 vs 预期：里程碑文案 `position-complex.ts:96-101` 写「Lv10 边路往返跑动体力消耗 −4%」「Lv20 耗体总减免 −7%」；
  实测（`complex:w:L10` vs `baseline-neutral`，按位置终场体力）PES W 位 Δ = −0.01pp、fast W 位 Δ = +0.17pp，
  在噪声内，即两段收益都拿不到。
- 复现：`npx tsx scripts/s6-balance/s6-systems.ts --seed=20261218 --n-pes=8 --n-fast=40 --only=complex`，
  看 `systems.json` 里 `complex:w:L10` 的 `staminaByPosition.W` 与 `staminaByPositionDelta.W`。
- 影响：S6 付费设施的两段承诺收益完全无效（玩家花钱买不到）。

## A2（P1）门将馆「脱手/二次补射减免」字段从未被读取

- 位置：`src/game/position-complex.ts:457` 生成 `gkParryReduction`（Lv5 `0.04`、Lv20 `0.08`）；
  在 `src/game` 其余文件（排除 `position-complex.ts` 与测试）引用次数 **0**。
- 触发条件：任何有 `positionComplex.gk ≥ 5` 的正式赛。
- 实际 vs 预期：文案 `position-complex.ts:120-127` 写「Lv5 扑救后脱手/二次补射风险 −4%」「Lv20 脱手风险总计 −8%」；
  引擎没有任何读取点，`state.log` 里 save/spill 的判定不含该项。
- 复现：`systems.json` 的 `positionComplexFieldUsage` 中 `gkParryReduction.engineRefs = 0`；
  实验 `complex:gk:L5/L10/L15/L20` 的 `spills/场` 无显著下降（fast L5 1.475 → L20 1.425/场，n=80，在噪声内；PES 各等级 0.25/场）。
- 影响：门将馆 Lv5/Lv20 的里程碑收益无效，仅剩 `exec`、`gkLongShotSave`、`gkCrossClaim`、`gkOneVOneSave` 生效。

## A3（P2）两翼馆 Lv20「传中/倒三角衔接攻门稳定性」未接线

- 位置：`src/game/position-complex.ts:456` 的 `wCrossAssist`（`0.020`），引擎引用 **0** 次。
- 实测：`imprint`/射门链路里没有任何 `wCrossAssist` 读取点；`complex:w:L20` 的 xG Δ 在 PES 为 `+0.031 [-0.137, 0.217]`（噪声内）。
- 影响：Lv20 文案的额外 +4% 攻门稳定性不存在。

## A4（P2）里程碑文案百分比与引擎实际系数普遍不一致（2–5 倍）

- 位置：`src/game/match/resolution.ts:1373-1401`（射门/门将/中卫）、`716-726`（传中）、`312-338`（传球）。
  例：`stBoxOnTarget = 0.020` 只按 `×0.42` 生效（`resolution.ts:1380`）≈ +0.84pp，文案写「射正率 +4%」；
  `cbBoxBlock ×0.18`、`gkLongShotSave ×0.42`、`gkCrossClaim ×0.28`、`gkOneVOneSave ×0.42`。
- 代码注释（`resolution.ts:1372`）说明这是「全满严格控制在 ~10% 强度上限」的刻意缩放。
- 实际 vs 预期：文案按未缩放百分比展示，玩家/测试预期会比实际高 2–5 倍；这不一定是 bug，
  但 UI 文案与实际系数必须二选一改齐，否则「专项馆满级」的收益宣传失真。
- 复现：`systems.json` 的 `positionComplexFieldUsage` + 上述行号。

## A5（P2）重复技能不会翻倍生效，但会留下永远为 0 的第二条统计行

- 位置：`src/game/match/engine.ts:3839-3846` 的 `markSkill` 用 `.find()` 只命中第一条；
  而 `src/game/pes/settle.ts:144-146` 按 `player.skills` 的每个元素各推一条 `skillStats`。
- 实测：`skill:through_ball:dup`（同一技能在 `skills[]` 里出现两次）与单次版本逐场逐位一致
  （PES n=16 / fast n=80，xgΔ 配对差 **0 [0, 0]**），但 `duplicateSkillInstances` 为 PES 96 / fast 480。
- 影响：数值上安全（不会翻倍），但赛后技能统计会多出一行 0 触发记录，UI/数据导出会误导；
  旧存档若存在重复技能 id，应按 `Set` 去重后再展示。

## A6（P3）主场氛围系数在两个引擎不一致（0.5 vs 0.35）

- 位置：`server/match-job.ts:202` 只给 `MatchEngine` 传 `homeAtmosphereScale: 0.5`；
  `PesEngine` 分支不传，`src/game/pes/spec.ts:480` 默认 `homeAtmosphereScale: 0.35`。
- 实际 vs 预期：同为主队，PES 的主场氛围加成是 fast 的 70%。
- 实测：`facility:stadium:25` vs 基线，fast xG Δ `+0.237 [0.063, 0.433]`；PES `+0.095 [-0.071, 0.239]`（n=16，方向一致但未检出）。
- 判定：两引擎「主场优势」口径不同，属于「参数未转发」；不确定是否有意，需产品确认。

## A7（P3）技能触发不按位置门控，跨位置携带会在非预期位置生效

- 位置：`src/game/match/resolution.ts`（各技能 `carrier.skills.includes(...)` 判定，无位置检查）。
- 实测（`skill:sh_box_defense:squad`，把「禁区防守」装在全员身上）：
  PES 触发分布 W 394 / CB 327 / CM 313 / ST 2；fast W 235 / CB 67 / CM 87 / GK 29。
  `st_breakaway:squad` 在 PES 触发 ST 221 / W 61 / CM 3；fast W 82 / CM 10 / ST 5。
- 判定：若技能书按位置限制获取，则引擎侧不门控是设计选择；若允许跨位置携带，则是「错位收益」。
  报告按「已实测的触发分布」列出，不下结论。
- 位置型球风烙印没有这个问题：`imprint:box-wall` 只在 CB 触发（PES 5 / fast 14），`claim-cross` 只在 GK（1 / 12）。

## B 系列（§十 调用链审计，worker-report）

> 审计范围：`server/match-job.ts` → `server/match-scheduler.ts` → 两套引擎（`pes/game.ts`、`match/engine.ts`）→
> `resolution.ts` / `management.ts` / `tactical-plan.ts` / `super-ai-matchday.ts` 的真实调用链。
> 方法：读源码 + 静态引用计数 + 同种子实跑对照（`scripts/s6-balance/super-ai.ts`，产物在未跟踪的 `scripts/s6-balance/out/super-ai/`）。
> 基线仍是 `ea2999a`；复现种子统一 `20261218`。

### B1（P1）快速引擎完全不消费 `matchPlanRules`：自定义比赛计划在纯 AI 联赛里 100% 无效

- 位置：
  - 字段传递链是通的：`src/game/match/types.ts:416`（`matchPlanRules`）→ `src/game/match/team.ts:152,192`（存进 `MatchTeamState`）。
  - **PES 消费**：`src/game/pes/game.ts:921-945`（`hasCustomRules` → `evaluateCustomMatchPlanRules`），
    并在 `:949-960` 执行规则的 `linkedSub`、`:1013-1040` 下发心态/指令并写 `planRuleName` 播报。
  - **fast 不消费**：`src/game/match/engine.ts:3937-3992` 的 `applyMatchPlans` 只处理 `team.matchPlan`（内置预案 id）与
    `team.aiCoach`，全文 **0 次**出现 `matchPlanRules`（`grep -c matchPlanRules src/game/match/engine.ts` = 0）。
  - 连带效应：`src/game/ai-tactics.ts:604-606` 在「有自定义规则」时直接 `return null`（设计上让规则优先），
    所以在 fast 里这类球队**既不会切自定义规则，也不会走 AI 教练临场调度**。
- 实跑证据（`scripts/s6-balance/super-ai.ts --only wiring`，两队都 `aiCoach=true` + 同一份超级AI 规则 + 同一份自动换人，同种子）：

  | 引擎 | 比分 | 规则切换次数 | AI 教练切换次数 | 换人指令 |
  |---|---|---|---|---|
  | PES | 4-2 | **6** | 0 | 10 |
  | fast | 1-4 | **0** | **0** | 10 |
  | PES（第二颗种子）| 4-2 | **4** | 0 | 10 |
  | fast（第二颗种子）| 3-5 | **0** | **0** | 10 |

- 正式赛口径的触发条件：任意 `lineup.matchPlanRules` 有 `enabled` 规则的比赛，且双方都没有真人教练
  （`server/match-job.ts:190-202` 的 `live = !job.home.ai || !job.away.ai` 为 false → 走 `MatchEngine`）。
- 实际 vs 预期：预期与 PES 一致（按分钟/净胜球切换，实测 PES 1.33 次/场 [0.71,1.96]，n=12）；
  实际 fast **0 次**（配对差 **0.000 [0,0]**，n=12）。
- 影响：
  1. 超级AI 的「领先两球降速保体 / 终盘领先一球控场 / 60′后落后反扑 / 72′后全力强攻 / 两回合总比分判断」
     在纯 AI 联赛（绝大多数场次）**完全不生效**，只在有真人参与的 PES 比赛里生效。
  2. 玩家自己配置的自定义比赛计划同理：看球时（PES）会切换，后台结算（fast）不会，同一套指令两种行为。
  3. 这**不是**隐藏加成，而是「少了一条决策链路」：两引擎都不读任何超级AI 标记（见 B5）。
- 级别：**P1**（功能失效 / 双引擎行为不一致；不是数值失衡，也不产生超额收益）。

### B2（P1，已核实为「正确」，不是 BUG）两回合总比分（`shootoutOffset`）在两套引擎都被正确转发

- `server/match-job.ts:193,202` 把 `job.competition?.aggregateOffset` 传给两套引擎；`src/game/cup-run.ts:37` 同理。
- 消费点：`src/game/pes/game.ts:925-930` 与 `src/game/match/engine.ts:3918,3950-3956` 都用
  `effectiveDiff = scoreDiff + offsetDiff`（按本方主客方向取号），与 `tactical-plan.ts:1041` 的 `matchesScoreCond` 对齐。
- 实测（决策层固定快照，无引擎）：
  - 本场 1-0 + 首回合 1-0（总比分 +2）→ **开球即**触发「领先两球降速」；
  - 同样的本场 1-0 但去掉 offset → 只到 **70′** 触发「领先一球控场」；
  - 本场 0-1 + 首回合 0-1（总比分 −2）→ 60′ `trail_push`、**72′ 升级为** `trail2_allout`；去掉 offset 则 72′ 不升级。
- 结论：主客方向、offset 符号、规则优先级都没有问题；B1 修好后这条链路在 fast 才能生效。

### B3（P3）`autoShout` 的入口条件两引擎不同（PES 只看 autoShout，fast additionally 要求 aiCoach）

- `src/game/pes/game.ts:899`：`if (!team.autoShout || reservesManualShout(...)) continue`
- `src/game/match/engine.ts:4063`：`if (!team.aiCoach || !team.autoShout || reservesManualShout(...)) continue`
- 正式赛影响：`server/match-job.ts:164` 对 AI 球队传 `aiCoach: !!(locked.ai || locked.aiTakeover)` = true，
  所以纯 AI 比赛两引擎都会自动喊话；「人类教练的阵容跑 fast 引擎」这一组合在正式赛不存在（有真人就走 PES）→ 目前无实害，属口径分叉。
- 超级AI 预约喊话走的是另一条路（`server/match-job.ts:205` `engine.scheduleShouts(job.liveShouts)`，两引擎都调），
  实测 `superAiShoutSchedule` 的 4 条快照喊话（1′/45′/75′/95′）被夹紧到 1′/45′/75′/**85′**（`src/game/super-ai.ts:294-303` 的上限），
  两引擎实际都是 **3.0 条/场** vs 对照 **0 条/场**（n=12，种子 20261218）。

### B4（P3）同一赛事里并存三种规则版本（v2 / v3 / 4），`matchRuleSet` 遇到 4 会抛错

- `src/game/match/time.ts:8` `MATCH_RULES_VERSION = 3`；`matchRuleSet`（`time.ts:18-25`）对 `4` 直接 `throw`。
- 但 `src/game/pes/settle.ts:108` 把 PES 的 `MatchState.rulesVersion` 写成 **4**；
  `src/game/events/draft-cup.ts:891` 又按 `isPlayerMatch ? 3 : 2` 在同一杯赛里切两套模型。
- 目前可达性：`MatchEngine` 只在 `engine.ts:227` 从**自己序列化**的 v2/v3 存档恢复时调用 `matchRuleSet`，
  没有调用点把 PES 存档喂进去 → **潜在**问题，未复现崩溃。
- 影响：若以后把 PES 战报当可续跑存档（或统一存档格式），首次续跑即抛 `不支持的比赛规则版本：4`；
  另外，人类参与的 draft cup（v3，0.1 s 连续 tick）与本报告测的 v2 是不同模拟模型，本报告的数字不描述那类比赛。

### B5（P3）快速引擎的 `state.stats.possession` 单位是**秒**，不是百分比

- 引擎内部累加控球秒数，只有 `createMatchRecord`（`src/game/match/setup.ts:307`）调用
  `normalizePossession`（`engine.ts:4187-4193`）才折算成百分比。
- 实测（`scripts/s6-balance/super-ai.ts --only consistency --pairs 4`）：
  - fast 原始 `state.stats.home.possession + away.possession` = **891.6 / 895.5 / 899.0 / 899.9**；
  - 同一批 PES 原始 state = **100**（已是百分比）；两引擎经 `createMatchRecord` 后都是 100。
- 影响：正式结算链路已归一化（无线上问题）；但任何直接读 `MatchEngine.state.stats.possession` 的新代码（面板、报表、导出）
  会显示 ~900% 控球。属「陷阱级」P3，建议在引擎 `simulate()` 返回前就归一化，或在字段注释里标注单位。

### B6（P3）统计 vs 事件一致性：进球一致、射门无法逐条核对

- 进球：PES / fast 各 4 场（种子 20261218 + fnv1a 派生），`stats.{home,away}.goals` 与 `log` 里 `type==='goal'` 的计数
  **8/8 全部一致**（例：PES 3/3、fast 7/7）。
- 射门：两引擎的 `log` 里都**没有逐脚 `shot` 事件**（`type==='shot'` 计数为 0，射门只进 `stats` 与解说），
  因此「射门数 vs 事件」**无法核对，标 UNTESTED**，不算已审计。
- 黄红牌：`log` 用 `entry.card` 标记而不改 `type`，本轮的对照口径未跑通 → 同样标 UNTESTED。

### B7（审计通过，无发现）参数转发与主客方向

- `server/match-job.ts:160-200` 逐项转发：`matchPlanRules`（经 `locked.team.lineup` → `teamInputFromAI`）、`autoSubs`、
  `aiCoach`、`tacticsStage`、`stadiumStage`、`weatherStage` + `weatherHomeAdvantage`（S5 设施门控）、
  `positionComplex`（`season >= 6` 门控）、`chemistryBonds`/`chemistryLocks`/`chemistryBondVersion`、
  `coachBondIds`、`satisfactionEffects`、`setPieceRoutines`、`shootoutOffset`。除 B1 的「fast 不消费」外，**没有发现漏传的参数**。
- 主客方向：`super-ai.ts` 的观察视角按 leg 0/1 翻转后，PES 规则触发次数 leg0/leg1 = 5/11、14/11、6/10（`super-vs-super`/`super-home-vs-plain`/`super-conserve`），
  换边不改变触发量级，**未发现主客倒置**。
- 引擎里不存在任何超级AI 专用加成：`grep -i 'super-?ai'` 在 `src/game/match/engine.ts`、`src/game/pes/game.ts`、
  `src/game/pes/sim.ts`、`src/game/match/resolution.ts`、`src/game/match/management.ts`、`src/game/pes/settle.ts` 命中 **0**；
  另有 72 组同种子对照（同决策「超级AI 生成」vs「手工原样挂载」）**72/72 逐位一致**（`super-ai.json.controls`）。

## 未审计（明确不当作已审计）

- `server/match-scheduler.ts`、`server/match-job.ts` 的排队/锁定/重算链路（只读了初始化参数段）。
- `src/game/pes/settle.ts`、`sim.ts` 的体力/伤病/换人时间单位（只看了 W 位耗体一处）。
- `src/game/match/management.ts`、`shouts.ts`、`tactical-plan.ts`、`super-ai-matchday.ts`（超 AI = §8，UNTESTED）。
- 杯赛/两回合总比分、点球大战、加时（本次全部 `knockout:false`）。
- 统计与事件一致性（本次只看 `stats` 聚合与 `skillStats`，没有逐条对 log）→ B6 补了「进球」一项，射门/卡片仍未审计。
- `src/game/match/engine.ts` 的体能/伤病/换人时间单位（只覆盖了换人与喊话的真实分钟，未审体能衰减公式）。
- 杯赛/点球大战/加时（本轮 `knockout:false`；`shootoutOffset` 只做了决策层与转发审计，没有跑到点球）。
