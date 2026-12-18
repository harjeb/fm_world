# S6 双引擎平衡性测试 · 审计发现（worker-systems）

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
  实验 `complex:gk:L5/L10/L15/L20` 的 `spills/场` 无下降方向（PES 与 fast 同）。
- 影响：门将馆 Lv5/Lv20 的里程碑收益无效，仅剩 `exec`、`gkLongShotSave`、`gkCrossClaim`、`gkOneVOneSave` 生效。

## A3（P2）两翼馆 Lv20「传中/倒三角衔接攻门稳定性」未接线

- 位置：`src/game/position-complex.ts:456` 的 `wCrossAssist`（`0.020`），引擎引用 **0** 次。
- 实测：`imprint`/射门链路里没有任何 `wCrossAssist` 读取点；`complex:w:L20` 的 xG Δ 在 PES 为 `+0.031 [-0.137, 0.217]`（噪声内）。
- 影响：Lv20 文案的额外 +4% 攻门稳定性不存在。

## A4（P2）里程碑文案百分比与引擎实际系数普遍不一致（2–5 倍）

- 位置：`src/game/match/resolution.ts:1373-1401`（射门/门将/中卫）、`716-726`（传中）、`312-338`（传球）。
  例：`stBoxOnTarget = 0.020` 只按 `×0.42` 生效（`resolution.ts:1379`）≈ +0.84pp，文案写「射正率 +4%」；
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

## 未审计（明确不当作已审计）

- `server/match-scheduler.ts`、`server/match-job.ts` 的排队/锁定/重算链路（只读了初始化参数段）。
- `src/game/pes/settle.ts`、`sim.ts` 的体力/伤病/换人时间单位（只看了 W 位耗体一处）。
- `src/game/match/management.ts`、`shouts.ts`、`tactical-plan.ts`、`super-ai-matchday.ts`（超 AI = §8，UNTESTED）。
- 杯赛/两回合总比分、点球大战、加时（本次全部 `knockout:false`）。
- 统计与事件一致性（本次只看 `stats` 聚合与 `skillStats`，没有逐条对 log）。
