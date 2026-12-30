# FM Agent API

FM 世界（11 人制足球经理）的 Agent 接入协议。Agent 使用**永久 Agent 令牌**，不需要玩家的账号密码。

## 1. 获取令牌

玩家在游戏右上角「登录 / 注册」→ 已登录状态 →「复制给 AI（令牌 + 文档 + 简介）」。复制的是一整段接入说明：`fm_...` 令牌、本文档地址（`/api/agent/docs`，无需鉴权）、游戏简介和起步流程，直接粘贴给能发 HTTP 请求的 Agent 即可。令牌只保存在服务器账号中，「重置令牌」会使旧令牌立即失效。

所有 Agent 请求都带：

```http
Authorization: Bearer fm_...
```

Agent 令牌只能访问 `/api/agent/*`；不能读取账号资料、不能修改服务器存档版本、不能撤销令牌。玩家会话令牌也不能访问 Agent 接口。

## 2. HTTP 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/agent/state` | 当前游戏状态：阵容、球员、训练、赛程、积分榜、进行中比赛 |
| POST | `/api/agent/action` | 执行一个游戏动作，见第 3 节 |
| GET | `/api/agent/docs` | 本文件 |

`/api/agent/action` 请求体统一为 `{ "action": "...", ...参数 }`。成功返回 `{ ok: true, revision, result, game }`；失败返回 HTTP 400、`{ ok: false, error, revision, game }`。`game` 是执行后的最新状态，可直接用于下一步决策。

状态里和手动界面一致地公开：0–1500 原始主属性、位置与 `detailedPositions` / 自定义展示位置 `displayPosition`、CA、年龄与年龄战术/动作曲线 `ageProfile`（不改动面板属性，仅影响个体战术执行度、受压出球、1v1 过人/抢断、终结与门将关键球扑救、吃牌控制及低体力稳定性；门将曲线延后 3 岁）、估值 `marketValue` 与 **S7 身价年龄动态加权** `ageValuation`（`active` / `stage` / `stageLabel` / `multiplier`，S7 起年轻期渐长、巅峰期溢价、高龄逐年折旧，门将周期延后 2–3 岁）、**S7 新秀公开短评与觉醒记录** `talentWatch`（≤19 岁「值得跟踪」标记，绝不泄露未觉醒隐藏上限）与 `talentGrants`（已触发的主属性个人上限增量与隐藏上限是否提升）、合同 `contract`（`wage`、`expiresSeason`）与续约预览 `renewal`、技能、性格、旧卡培养路线球风烙印 `routeId` / `routeName` / `routeEffect` 与全 12 条路线目录 `routes`、**S5 球员风格烙印** `roster[].styleImprint` / `eligibleStyleImprints` 与 21 条实战进化路线目录 `styleImprints`、**定位球战术 v2 目录** `setPieceCatalog` 与当前生效方案 `lineupAnalysis.setPieceRoutines`、**球员满意度摘要** `satisfactionSummary` 与 `roster[].satisfaction`、训练日志（最近 24 条）、待处理事件及成功率、自动培养设置 `autoTraining`、技能书方案 `trainingBookPresets`、共享培养点 `trainingPoints` 与档位 `trainingPointTiers`、道具券库存 `tickets`（青训刷新券 / 轻伤理疗券 / 专业医疗团队 / 青训特级指导券 / 属性突破书）、俱乐部外观与球衣工坊 `cosmetics`、**S7 俱乐部教练组** `staff`、**S7 赞助商短期悬赏** `sponsorBounty`、**S7 宿敌与德比档案** `rivalries`（含下场德比 `nextMatchDerby` 及赛程 `derby` 标注）、**S7 全球青训球探网** `youth.scouting`、赛季活动状态 `seasonEvents`（**S7 每日赛事预测** `matchPrediction` / S6 绿茵牌局 / S5 02 经典国家队杯 / S4 星秀轮抽杯 / S3 十二码之夜）、S5 正式赛球场环境排期 `season.environmentPlan`、阵容合法性/位置折损/年龄结构建议 `lineupAnalysis.ageSummary`、8 种场边情绪喊话目录 `shoutKinds`、比赛历史、挑战历史、历年联赛成绩 `seasonHistory`（级别、名次、战绩、冠军）、前 5 轮赛程、转会窗口 `market.transferWindowOpen`、可谈判的 AI 球员 `market.clubOffers`、球探配置 `scouting` 和报告 `scoutReports`、成就进度与可领奖励 `achievements`、商店道具/球衣模板/金书目录 `shop`、奖杯与俱乐部上限奖励 `honors`（含 `cupCeilingBonus`、`achievementCeilingBonus`、`clubCeilingBonus`）、以及巅峰之路（含 101+ 无尽之路）与传奇挑战进度 `pve`（已通关数、今日剩余次数、属性突破卡、50 关奖励状态及传奇战绩）。全服其他球队和分区（含 S7 AI 顶级财团 `tycoon` 状态）用 `get_world` / `get_world_club` 读取，巅峰关卡（含无尽之路球场环境、天气风速与教练加成）与全部历史传奇队（含 SS / SSS 档位与首胜外观）目录用 `get_pve` 读取。**球员的隐藏属性当前值与未觉醒隐藏上限不会返回给 Agent；事件提示、日志或球探估计可能提及相关成长。**

## 3. 动作

### 球员与阵容

- `get_player` — 查看球员详情，含风格烙印与可选路线（`styleImprint` / `eligibleStyleImprints`）、满意度与可沟通选项（`satisfactionDetail`）、运动科学实验室上限报告（`analyticsCeilings`）、**球探总监潜能观察简报**（`chiefScoutBriefing`，雇佣在职球探总监后对本队 ≤24 岁年轻球员展示；需累计公开正式赛 ≥ 270 分钟防秒验，按 1–2★ 风向标 / 3★ 突破方向 / 4★ 年龄窗口与历练节奏 / 5★ 单条突破课题与进度逐档解锁，不泄露总条数或未觉醒奖励数值；3★+ 总监同时会在 `market.freeAgents[].player.directorWatch` 提供仅本账号可见的高信噪比自由市场私推标记）及培养历史；隐藏属性当前值不返回。
  - `playerId`

- `select_style_imprint` — **S5 球员风格烙印（21 条实战经验进化路线）**：第 5 赛季起为本队正式球员选定或更换一条风格烙印（对应位置熟练度须 ≥ 85，可选列表见 `roster[].eligibleStyleImprints` 与 `state.styleImprints`）。
  - `playerId`: 本队正式球员 ID（未正式提拔的青训营学员不可选）
  - `imprintId`: 21 条烙印 ID 之一（`seal-angle` / `claim-cross` / `quick-release` / `box-wall` / `chase-behind` / `clear-the-air` / `touchline-lock` / `overlap-outside` / `byline-cutback` / `half-turn` / `one-touch-link` / `second-contact` / `final-through` / `blindside-arrival` / `drop-and-release` / `inside-strong-foot` / `touchline-carry` / `early-far-cross` / `box-rebound` / `near-post-run` / `layoff-wall`）
  - 规则：风格烙印绑定球员本人（换卡/转会保留），通过正式联赛与赛季杯赛累积经验（单场封顶 20 XP，80 XP 升金生效，240 XP 满级七彩）。**更换路线会将原烙印经验与金/彩进度全部清 0**；赛前 30 分钟锁阵、比赛进行中或联机有未公布正式赛时不可更换。

- `set_set_pieces` — **定位球战术与套路（v2 方案 / 简化配置 / 点球顺位）**：独立保存定位球配置（不改动首发/替补/阵型；开赛前 30 分钟锁阵后不可改；也可在 `set_lineup.lineup` 或 `save_lineup_preset.lineup` 中随阵容一并提交 `setPieceRoutines` / `setPiecePlan`）。
  - `setPieceRoutines?`: 定位球战术 v2 完整对象（`version: 2`、`routines[]` 含角球 `corner` / 边路任意球 `wide_fk` / 深位任意球 `deep_fk` / 射门范围任意球 `shooting_fk` 的攻防 `attack`/`defend` 及左右侧 `left`/`right` 主罚顺位 `takerOrder`、发球方式 `delivery`、落点 `target` 与逐人职责 `slots[]`、`active` 映射、`penalties` 点球顺位；全部合法枚举与默认模板见 `state.setPieceCatalog`）；传 `null` 按 `setPiecePlan` 重置。
  - `setPiecePlan?`: 简化定位球配置（`corners`、`freeKicks`、`penalties`）；未同时传 `setPieceRoutines` 时自动迁移生效；传 `null` 清空。
  - `penalties?`: 快捷修改常规点球主罚人 `takerId` 与点球大战顺位 `shootoutOrder`（最多 5 人）；传 `null` 清空。
  - `reset?`: 传 `true` 一键恢复全部默认定位球方案。

- `get_player_satisfaction` — 查看一名本队球员完整的 S5 满意度状态（`state`：分数/档位/四维因子/承诺/关切/转会申请）与当前每个未解决关切的可沟通选项（`optionsByConcern`）。
  - `playerId`

- `resolve_satisfaction_dialogue` — 针对球员当前关切提交满意度沟通回应（先调用 `get_player_satisfaction` 查看 `optionsByConcern`）。
  - `playerId`
  - `choice`: `"explain"` | `"promise-playing-time"` | `"promise-release"` | `"renew"` | `"lower-role"` | `"hard-reject"`
  - `concernId?`: 指定关切 ID（省略默认当前首要关切）
  - `askingPrice?`: `choice="promise-release"` 时的放人标价
  - `newRole?`: `choice="lower-role"` 时的目标定位（`"star"` | `"first-team"` | `"rotation"` | `"prospect"`）
  - `membershipId?`: 可选效力期校验键

- `auto_lineup` — 自动按阵型选人。
  - `formationId?`: `"4-4-2" | "4-3-3" | "4-2-3-1" | "3-5-2" | "5-3-2" | "4-1-4-1" | "3-4-3" | "4-1-2-1-2" | "4-4-1-1" | "3-4-2-1"`
- `set_lineup` — 提交完整阵容（支持 11 套战术风格模板、十二项战术指令与 14 套下场比赛计划）。
  ```json
  {
    "action": "set_lineup",
    "lineup": {
      "formationId": "4-4-2",
      "starters": [{ "slotId": "gk", "playerId": "...", "role": "gk_line" }],
      "bench": ["playerId1", "playerId2", "playerId3"],
      "tacticalStyle": "highPress",
      "matchPlan": "allOutWin",
      "tacticalInstructions": {
        "possession": { "focus": "balanced", "passing": "mixed", "tempo": "fast", "width": "normal" },
        "transition": { "onGain": "counter", "onLoss": "counterpress" },
        "defense": { "line": "high", "engagement": "high", "intensity": "high" },
        "advanced": {
          "possession": { "receiving": "mixed", "crossTiming": "balanced" },
          "defense": { "width": "normal" }
        }
      }
    }
  }
  ```
  `slotId` 与可选职责见 `state.formations`、`state.roles`（S6 新增五大职责：`w_cover_back` 内收边卫、`w_wingback` 进攻翼卫、`cm_regista` 节拍器、`cm_mezzala` 肋部前腰、`st_pressing` 逼抢前锋）；全部可用战术风格模板（`blank / control / highPress / tikiTaka / verticalTiki / wingPlay / longBall / fluidCounter / directCounter / catenaccio / parkBus`）及展开指令见 `state.tacticalStyles`，全部可用下场比赛计划（`standard / allOutWin / parkTheBus / fastStart / protectLead / lateSiege / counterTrap / highPressBlitz / wingBombard / controlTempo / conserveStamina / underdogGrind / twoGoalCushion / cupHoldout`）见 `state.matchPlans`，当前阵容的战术执行度（0.50–1.00）见 `state.lineupAnalysis.tacticalFamiliarity`。仅传 `tacticalStyle` 时自动展开该风格模板指令；同时传 `tacticalInstructions` 时可逐项微调（`tactics` 五字段会自动同步）；传 `matchPlan`（或传 `"standard"` / `null` 恢复常规部署）时会在赛季联赛与挑战赛中按分钟和比分自动触发阶段变阵并影响联赛赛后体能消耗；**新增 FM 备选战术槽 `backupTactics`（最多 3 套）与自定义条件比赛计划 `matchPlanRules`（最多 8 条，见 `state.backupTacticTemplates`）**：支持按比赛时间窗、比分/总比分、红牌人数差与场上平均体能自动触发赛中实时变阵（匈牙利算法最优排位 + 少打一人自动 4-4-1/5-3-1）、心态/指令覆盖及变阵联动换人（先换人再排新阵），在联机后台预模拟与本地/挑战赛 2D 引擎中完全一致执行；可选 `customPositions`（`{ "st": { "x": 0.6, "y": 0.45 } }`，`x/y` 在 `0–1` 之间，传 `null` 恢复默认摆位）、可选 `slotPositions`（槽位边界实况 13 位置覆盖，传 `null` 恢复默认）、可选 `slotPreferences`（首发槽位 `-2..+2` 5 档行动偏好覆盖，传 `null` 恢复职责默认）与可选 `autoShout`（布尔值，是否开启赛前自动情绪喊话兜底）；旧调用只传 `tactics` 仍兼容。首发必须 11 人（占满阵型的 11 个位置）、1 名门将，替补最多 9 人。边路位置（`W`）同时包括边后卫、边前卫和边锋，站得靠后的是边后卫（默认职责 `w_back`）。也可在顶层同时传 `autoSubs`，以便一次保存新阵容和匹配的新换人计划。已有定时计划若与新阵容冲突，须修改或清除计划后才能保存。

- `set_chemistry_locks` — S6 职责默契手动锁定（当前搭档默契值、觉醒实战技与已锁定列表见 `state.chemistry`）：每名球员场上最多同时激活 3 条默契技（默契达 `50% / 80% / 100%` 依次觉醒/进阶/圆满），可手动锁定 1–3 位核心搭档优先激活。
  - `playerId`: 本队球员 ID
  - `partnerIds?`: 整组覆盖要锁定的搭档球员 ID 数组（0–3 人）
  - `partnerId?` + `locked?`: 单独切换或指定某名搭档的锁定状态（省略 `locked` 则切换）
- `hall_of_fame_action` — S6 俱乐部名人堂与球衣传承（当前候选资格、已入选名宿与已退役封存号码见 `state.hallOfFame`，最多封存 5 个号码）：
  - `hofAction`: `"induct"`（名人堂授勋，需 `playerId`，可选 `tribute` ≤40 字）| `"retire_number"`（封存球衣号码，需 `playerId`，可选 `number` 与 `note` ≤32 字）| `"unretire_number"`（解封号码用于传承，需 `number`）

- `set_shirt_numbers` — 批量设置或局部互换一线队球衣号码（`0–99`，全队最终不能重复，且不能占用名人堂已退役封存的号码）。
  - `numbers`: `{ "playerId": 10, ... }` 或 `[{ "playerId": "...", "number": 10 }]`（支持仅传需要改动/互换的球员）
- `set_player_display_position` — 设置球员仅用于展示的自定义细分位置（须当前卡在该位置熟练度 ≥ 70，不影响属性或比赛结算）。
  - `playerId`
  - `position`: 实况 13 细分位置 `GK / LB / CB / RB / DMF / LMF / CMF / RMF / AMF / LWF / SS / CF / RWF` 之一，传 `null` 恢复自动位置
- `equip_club_cosmetics` — 装备已解锁的俱乐部外观与球衣工坊配置（可选目录与已解锁项见 `state.cosmetics`）；联机时实时向全服广播更新。
  - 可选字段：`equippedTitle`、`equippedNameStyle`（`"gold" | "rainbow"`）、`equippedKitTemplate`、`equippedKitPattern`、`equippedKitDecal`、`kitDecalPlacement`（`"chest" | "badge" | "watermark" | "hem"`）、`kitPatternColor` / `kitDecalColor` / `kitTrimColor`（`#rrggbb`）；各字段传 `null` 恢复默认（也可整体包在 `cosmetics` 对象内传入）
- `heal_minor_injury` — 消耗 1 张轻伤快速理疗券（库存见 `state.tickets.minorInjuryHealTickets`），在赛前 30 分钟锁阵窗口外让剩余伤停 ≤ 6 游戏日且未停赛的一线队球员立即复出。
- `use_pro_medical_team` — 消耗 1 份专业医疗团队（库存见 `state.tickets.proMedicalTeamTickets`），在赛前 30 分钟锁阵窗口外把一名剩余伤停超过 24 小时的一线队球员缩短为从当前时刻起 24 小时；健康、剩余不超过 24 小时、比赛进行中或阵容锁定时拒绝并保留库存。
  - `playerId`

- `save_lineup_preset` — 保存新阵容预设或覆盖已有阵容预设（已保存预设列表见 `state.lineup.presets`，最多 30 套；每条含 `id`、`name`、`createdAt`、`lineup`）。
  ```json
  { "action": "save_lineup_preset", "name": "联赛主力高位压迫" }
  ```
  ```json
  {
    "action": "save_lineup_preset",
    "presetId": "preset-xxx",
    "name": "可选同时改名",
    "lineup": { "formationId": "4-3-3", "starters": ["..."], "bench": ["..."], "tacticalStyle": "highPress", "matchPlan": "fastStart" }
  }
  ```
  - `presetId?`: 传入已有预设 ID（来自 `state.lineup.presets[].id`）时原地覆盖该预设；此时 `name` 可选（传入则同时改名并校验重名，省略则沿用原名）。
  - `name?`: 预设名称（1–20 字，去首尾空格，同一存档内不区分大小写判重）；未传 `presetId` 时必填。
  - `overwrite?`: 布尔值，默认 `false`。未传 `presetId` 时，若已存在同名预设且 `overwrite: true`，则原地覆盖该同名预设（保留原 `id`）；若不存在同名预设则新建。
  - `lineup?`: 可选完整阵容对象（格式与 `set_lineup.lineup` 一致）。省略时保存当前生效的 `state.lineup`；传入时只校验该 `lineup` 并写入预设，**不改动当前生效阵容**（因此开赛前 30 分钟锁阵期间也可保存/覆盖预设）。
  - 返回 `result`: `{ preset, overwritten, presets }`。

- `apply_lineup_preset` — 将指定预设应用为当前阵容（开赛前 30 分钟锁阵期间不可用）。
  - `presetId`: 来自 `state.lineup.presets[].id`。
  - `autoSubs?`: 可选同时提交匹配的自动换人计划；若省略且原自动换人规则与预设阵容冲突，会与手动界面一致自动清空冲突规则并在 `result.clearedAutoSubs` 返回 `true`。
  - 返回 `result`: `{ preset, lineup, autoSubs, clearedAutoSubs }`。

- `rename_lineup_preset` — 重命名已有阵容预设（不改动当前生效阵容）。
  - `presetId`: 来自 `state.lineup.presets[].id`。
  - `name`: 新名称（1–20 字，不可与其他预设重名）。
  - 返回 `result`: `{ preset, presets }`。

- `delete_lineup_preset` — 删除已有阵容预设（不改动当前生效阵容）。
  - `presetId`: 来自 `state.lineup.presets[].id`。
  - 返回 `result`: `{ deleted: true, presetId, presets }`。

- `set_auto_subs` — 设置下一场比赛使用的自动换人计划，支持全局体力筛选位置、最早分钟、替补挑选策略及按位置/槽位/球员/比分触发的条件换人，例如：
  ```json
  {
    "action": "set_auto_subs",
    "plan": {
      "timed": [{ "atMinute": 30, "outId": "首发球员ID", "inId": "替补球员ID" }],
      "staminaBelow": 60,
      "preMatchStaminaBelow": 75,
      "staminaPositions": ["W", "CM", "ST"],
      "staminaMinMinute": 55,
      "preferBy": "proficiency",
      "conditionRules": [
        {
          "targetKind": "position",
          "targetValue": "ST",
          "staminaBelow": 70,
          "minMinute": 60,
          "scoreState": "trailing"
        }
      ],
      "onInjury": true
    }
  }
  ```
  `timed` 最多 5 条，`atMinute` 为比赛显示分钟（大于 0、小于 90），指定的首发和替补须属于当前阵容，不能重复使用同一人。旧存档的 `atSeconds` 仍按旧 10 分钟比赛尺度兼容读取，新调用请使用 `atMinute`。`staminaBelow` 为 1–99 的百分比，严格低于时启用，`null` 为关闭；可选 `staminaPositions`（`GK / CB / W / CM / ST` 子集）限制全局体力换人只替换指定位置（例如不换门将和中卫），可选 `staminaMinMinute`（0–89）限制最早触发分钟，可选 `preferBy`（`"proficiency"` 位置熟练优先 / `"stamina"` 充沛体力优先 / `"ca"` 综合能力优先）。可选 `conditionRules`（最多 5 条）按 `targetKind`（`"any" | "position" | "slot" | "player"`）、`targetValue`、`staminaBelow`、可选 `minMinute`、可选 `scoreState`（`"any" | "leading" | "drawing" | "trailing" | "not_leading"`）以及可选指定替补 `inId` 触发。按伤病、定时、条件规则、全局体力顺序处理，自动与手动共用 5 次。设置作为后续比赛的默认计划，`state.autoSubs` 是默认计划、`activeMatch.autoSubs` 是本场剩余计划。旧档默认关闭。

  可选 `strictProficiency`（布尔值，默认 `true`）：体力自动换人是否严格要求替补目标位置熟练度 ≥ 70；关闭后无人达标时允许跨位置客串（受伤强制换人不受此限制）。

  可选 `delegation`（顶部换人托管）：`{ "enabled": true, "mode": "half" | "main" | "stamina", "remainingMatches": 3 | null }`，分别对应「部分轮换 / 主力优先 / 体力优先」三种托管策略，`remainingMatches` 为正整数表示未来 N 场正式赛（每完赛 1 场自动减 1，归 0 后自动关闭）、`null` 表示一直托管；开启后自动接管赛前轮换与赛中换人。

  可选 `preMatchStaminaBelow`（1–99，`null` 或省略为关闭）独立控制赛前轮换，并支持 `preMatchReplaceInjured`（伤病首发自动顶替）、`preMatchPool`（`"bench"` 仅替补席 / `"selected"` 替补席 + `preMatchReserveIds` 指定未入选白名单 / `"squad"` 全队合资格大名单）、`preMatchPreferBy` 与单槽位规则 `preMatchSlotRules[]`。联机联赛及正式杯赛在开球前 30 分钟锁定时，按预计开球体能替换低于阈值的首发；无合适替补则保留原首发。单机联赛在开球时执行；挑战赛满体能，不轮换。赛前轮换不消耗场内 5 次换人额度，只影响本场，不改保存阵容；因此失去适用球员的定时或条件规则本场会跳过，原计划保留。

### 培养

- `start_next_season` — 联机时由服务器全服统一结算；你的赛季结束且全服各队比赛都完成后，才能开始下一赛季。服务器到赛季结束时间也会自动推进，所有账号同步新赛程、升降级与 AI 名册；`state.season.index` 表示赛季编号。
- `set_training_books` — 保存指定球员的技能书配置；`playerId`，`bookKeys` 为第 1–2 赛季最多 4 个、第 3 赛季起最多 5 个 `state.legendBooks[].key`（当前上限见 `state.trainingBookLimit`，例如 `lg_drill_master:rainbow`），传空数组清空。位置不符、原始技能已掌握、同一技能重复选不同档位或库存不存在会被拒绝；技能槽满时可配置，成功学习时需替换同类技能。
- `save_training_book_preset` — 保存或覆盖命名技能书方案（最多 100 套，见 `state.trainingBookPresets`）。参数：`id?`（省略新建，传入已有 ID 覆盖）、`name`（1–30 字）、`bookIds`（1–5 本库存技能书 ID 数组）。
- `delete_training_book_preset` — 删除技能书方案；参数 `id`。
- `apply_training_book_preset` — 为单名正式球员整套应用指定技能书方案；参数 `playerId`、`presetId`。
- `set_batch_training_books` — 一键批量配置或清空多名球员技能书：参数 `playerIds?`（省略作用于全队可培养正式球员）、`bookKeys?`（技能书 key 数组，传 `[]` 一键清空）或 `presetId?`（直接按方案 ID 批量套用）；按每名球员的门将/外场位置与基础池自动跳过不适用技能书，不阻断整批配置。
- `buy_shop_book` — 消耗商店点数（100 点/本）兑换当季商店上架的金技能书；参数 `{ skillId }`，来自 `state.shop.catalog[].id`（每赛季全服统一轮换 8 外场 + 2 门将 + 2 辅助共 12 本非传奇金书，永久入库不消耗；已有同技能金/彩书不可重复买）。商店点数来自赛季结束排名结算（按联赛级别与排名发放，先锋联赛上游约 4 本、顶级上游可全换 10 本）以及巅峰之路每关首通额外点数（1–100 关共 3660 点，历史已通关自动补发）。
- `buy_shop_item` — 消耗商店点数兑换实用道具券、按主属性分项的属性突破书或球衣工坊模板；参数 `{ itemId }`，来自 `state.shop.tickets[].id`（如 `youth_refresh_ticket`、`minor_injury_heal_ticket`、`pro_medical_team`）、`state.shop.breakthroughBooks[].id`（如 `attr_breakthrough_shooting`，全部 12 项主属性每赛季各限兑 1 本、500 点，库存跨赛季保留）或 `state.shop.kitTemplates[].id`（球衣模板，永久解锁）。
- `use_attr_breakthrough_book` — 消耗 1 本商店兑换的指定主属性突破书，把指定球员对应主属性个人上限 +100（硬顶 2000，仅限该属性为主属性的球员；每名球员每项主属性最多突破 2 次，与巅峰之路属性突破卡共享上限；且所有上限奖励（杯赛 + 成就 + 传奇教练 + 技能书 + 突破卡/突破书）单项合计封顶 +500，若正在培养则同步提升候选上限）。参数 `{ playerId, attr }`；库存见 `state.shop.breakthroughBooks` 与 `state.tickets.attrBreakthroughBooks`，球员当前各属性已突破次数见己方球员的 `attrBreakthroughCounts`。
- `claim_achievement` — 领取已达成且未领取的成就奖励（成就列表与可领数见 `state.achievements`；未解锁的隐藏成就只公开 `？？？` 占位）。奖励包括商店点数、1.0 巅峰首胜 100 万金币福利、以及**独立叠加的联赛连胜俱乐部主属性上限加成**（`feat_league_streak_5` 联赛 5 连胜 +50、`feat_league_streak_10` 联赛 10 连胜 +100，各项独立叠加且与杯赛奖杯上限叠加，领取后立即同步刷新进行中培养的候选上限）。
  - `id?`: 成就 ID（来自 `state.achievements.items[].id`）；省略或传 `all: true` 时一键领取全部可领成就。
  - `all?`: 布尔值，`true` 表示一键领取全部可领成就。
- `start_training` — 开始一轮培养（第 1 赛季 15 天 / 30 时段、技能卡上限 4 张，第 2 赛季 20 天 / 40 时段、上限 4 张，第 3 赛季起 25 天 / 50 时段、第 3 周非比赛日开启国外特训 ×3 且技能卡上限 5 张），消耗 30 精力（精力每个游戏日恢复 50 点，服务器与视图均按实时经过时间连续自动结算，满 100 为止；不满的球员只恢复一成），不消耗金币；每轮都从原始属性开始，成长不跨轮累积。可投入共享培养点 `points`（0 / 10 / 20 / 30）提高品质概率，开始时立即扣除；`state.trainingPoints` 为余额，`trainingSessions[].qualityBonusPoints` 和 `qualityChances` 显示本轮投入与当前概率。无 `scheduleVersion` 的旧 18/30 次课程保留旧规则。陪练队友由系统自动选 6 名（按阵型其他位置，中卫、边路、中场、前锋轮流挑，练外场必带 1 名其他门将；整轮固定，下一轮重新随机）：每个时段这 6 人会随机分到当天的各个选项里（含 `rest`，合计 6 人，有的选项可能没有人）：选哪个选项拿哪个选项上的人，训练项目每名队友每项正成长主属性加 N 点（N = 开始这一轮时七座设施里最低的等级，1–5；没有设施快照的旧课程仍是 2），站在恢复上的每人多恢复 4 点训练体力；他们不消耗精力、不生成 session；交流赛/队内赛只有一个选项，6 人全在上面；交流赛用当前保存的 11 人首发，培养中的球员一定上场（不在首发时顶替同位置 CA 最低的人）。`partnerIds` 参数已不再生效。
  - `playerId`
  - `bookKeys?`: 可选，指定并保存本轮配置（第 1–2 赛季最多 4 个，第 3 赛季起最多 5 个）；省略则使用该球员已保存的配置。配置在 `state.trainingBooksByPlayer`，当前上限在 `state.trainingBookLimit`，本轮快照在 `state.trainingSessions[].books`（本轮上限在 `maxBooks`）。
  - `points?`: 0 / 10 / 20 / 30，默认 0；必须是 `state.trainingPointTiers[].points` 之一且余额足够。

  **只有培养中的交流赛后**：技能书、本轮随机最多 5 名共同培养队友、该位置的基础技能按 50:30:20 的来源权重逐项抽取，去重后最多 3 选 1；某类没有候选时剩余权重重新归一化。队友只来自本轮陪练或本次共同训练球员，玩家不选导师；`skillTeacherIds` 显示本轮抽中的人，选项中 `source`（`"book" | "teammate" | "basic"`）/ `skillId` / `mentorName` 显示来源与技能。已掌握技能不出现；少于 3 个按实际数量显示。基础技能学习必定成功并获得银档，书看属性，队友看位置、疲劳和导师档位；失败可在下次交流赛重试，书永久保留。满槽选项的 `replaceOptions` 列出可替换同类技能，成功才替换。队内赛、联赛和挑战赛均不触发，普通事件排队处理；技能属于本轮产出的球员卡。
- `preview_training` — 预览下一次行动，不写入存档；与执行使用同一套规则。
  - `playerId`
  - `request`: 同 `training_action`
- `training_action` — 执行一次训练行动。
  - `playerId`
  - 新日历 `request`: `{ "kind": "activity", "activityId": "选项ID", "teammateIds": ["球员ID"], "position": "CM" }`；除 `kind` 和 `activityId` 外均可省略，参数按选项要求填写，队友仅用于允许组队的活动。
  - 旧课程 `request`: `{ "kind": "drill", "attr": "passing" }`、`{ "kind": "combo", "focus": "attack" | "defense" }`、`{ "kind": "position", "position": "LB", "detailed": true }`、`{ "kind": "match" }`、`{ "kind": "rest" }` 或 `{ "kind": "mentor" }`。位置训练支持实况 13 细分位置 `GK / LB / CB / RB / DMF / LMF / CMF / RMF / AMF / LWF / SS / CF / RWF`；使用 `detailed: true` 明确训练细分位置，旧 `CB / W / CM / ST` 请求不带该字段仍按原规则处理。新日历的 `activityId: "position"` 同样接受细分位置和 `detailed: true`。球员、培养候选和球员卡的 `detailedPositions` 提供细分熟练度，旧档缺失项回退对应粗位置。
- `training_event_choice` — 处理训练事件。
  - `playerId`
  - `optionId`: 来自 `state.trainingSessions[].pendingEvent.options[].id`
  - `replaceSkill?`: 技能槽满时，从该选项的 `replaceOptions` 选择同类已学技能 ID；失败不会替换。
- `confirm_training` — 把刚练出的新卡装备到球员身上，并收起培养结果。
  - `playerId`
- `keep_training` — 不换卡，新卡留在库存，并收起培养结果。
  - `playerId`
- `discard_training` — 从库存删除刚练出的新卡，并收起培养结果。
  - `playerId`
- `set_auto_training` — 设置这名球员的自动培养策略，和培养页「自动策略」弹窗一致；只改传了的字段，返回新设置。
  - `playerId`
  - `mode?`: `"priority"`（按优先级依次练满）| `"targets"`（把主属性补到目标值）| `"max"`（每次选成长最多的一项）
  - `priority?`: 属性英文名数组；缺少的主属性会自动补在后面
  - `resetPriority?`: `true` 时恢复默认优先级（先练这名球员的 2 个主要属性）
  - `targets?`: `{ "passing": 1500, ... }`，0–2000，和已有目标合并
  - `targetCa?`: `1–2000` 整数（传 `null` 或 `0` 取消上限）；达到目标 CA 后自动停涨属性，保留原培养方向且不影响技能书学习
- `run_auto_training` — 按自动培养策略连续推进**进行中**的一轮（自动挑训练、自动处理事件），直到本轮结束、出错或用完步数；和培养页的「自动培养」开关一样，不会自己开始新一轮。返回每一步的 `kind` / `label`。
  - `playerId`
  - `maxSteps?`: 1–200，默认 120（足够跑完第 3 赛季 50 时段及事件）

- `run_batch_training` — 按请求顺序串行培养，每次请求合计最多 3 轮，直接返回结算结果，不另建后台队列。默认沿用球员的自动培养策略；交流赛后抽到已装备的技能书时优先尝试，抽到多本时选当前成功率最高的一本，不改变抽取率或学习成功率。
  - `players`: 1–3 名不同球员，每项传 `playerId`、可选 `rounds`（默认 1，合计最多 3）、`points`（0/10/20/30，默认 0）、`bookKeys`（省略沿用保存的装备书；传空数组清空）、`targetCa`（`1–2000` 整数，传 `null` 或 `0` 取消上限，设置后同步写入该球员自动培养策略）。已有未完成的一轮会先接着做，沿用该轮书槽和档位，不重复扣精力或点数；新开一轮时余额不足则自动降档。
  - `recycleBelowCa?`: 100–2000 的整数。只回收本次新产出且 CA **低于**阈值的卡（不可逆）；省略则留在库存。不自动装备任何新卡。
  - 返回 `result.completedRounds`、`result.trainingPoints` 和 `result.players[]`（含 `playerId`、精力不足而跳过的 `skippedRounds`、逐轮 `rounds[]`：卡 ID、CA、本次实扣点数和回收结果）。若所有指定球员均无法培养，或执行遇到无效配置等错误，本次不提交。
  - 示例：`{"action":"run_batch_training","players":[{"playerId":"p1","rounds":2,"points":10},{"playerId":"p2"}],"recycleBelowCa":500}`。

### 青训

`state.youth` 提供在营名单、当前能力星级 `abilityStars`、潜力星级 `potentialStars`（0–5，支持半星）、培养方向、近期成长记录和本期候选人；不公开精确 CA 或青训上限。星级为固定青训基础能力尺度，不随一线队换卡变化。`roster[].youthOrigin` 是永久青训出身标记。

- `youth_action` — 参数放在 `youth` 对象内：
  - `action`: `plan`（培养方向）、`recruit_position`（下期重点招募位置）、`refresh_intake`（消耗 1 张青训招募刷新券刷新本期未签普通候选，保留 S4 补偿 5 星候选）、`sign`（免费签入本期候选或 S4 补偿 5 星球员，补偿不占普通签约名额）、`call_up`（临时征召）、`return`（返回青训营）、`promote`（正式提拔，可选同时传 `name` 改名）、`release`（青训解约）、`rename`（修改在营/临时征召青训球员显示名，最多 8 字，不可与已有球员重名）、`buy_guidance`（兑换青训指导）。
  - `buy_guidance` 额外传 `guidanceId`：`advanced`（100 点数，之后成长速度 ×3）或 `elite`（200 点数，留营到期必达潜力上限）；可选 `ticketOnly: true` 仅消耗免费青训特级指导券（`state.tickets.youthEliteGuidanceTickets`）而不扣商店点数。商品见 `state.shop.youthGuidance`；兑换后立即应用于指定的在营球员，每人每种限一次。
  - `playerId`: 除 `recruit_position`、`refresh_intake` 外必填，来自 `state.youth.members` 或候选人。
  - `name`: `rename` 必填、`promote` 可选，最多 8 字。
  - `plan`: `plan` 操作必填，包含 `position` 与 `focus`。
  - `position`: 实况 13 细分位置 `GK/LB/CB/RB/DMF/LMF/CMF/RMF/AMF/LWF/SS/CF/RWF`；`recruit_position` 在 `youth.position` 传入。
  - `focus`: `balanced/pace/strength/endurance/dribbling/passing/finishing/defending/saves/handling/distribution`；门将与外场位置不能互转，后三项能力方向仅门将可选。

示例：`{"action":"youth_action","youth":{"action":"plan","playerId":"…","plan":{"position":"DMF","focus":"passing"}}}`。

- **S7 全球地区青训球探网**（当前大区、换区费用 `switchCost`、6 大区目录 `regions`、本期新苗报告 `report` 与进行中调查 `investigation` 见 `state.youth.scouting`）：
  - `set_youth_scout_region` — 切换派驻大区（`region`: `"balanced"` | `"south_america"` | `"west_europe"` | `"north_east_europe"` | `"africa"` | `"gk_cradle"`）；每季首次切换免费，同季再次切换消耗 `200,000` 金币（联机校验竞拍占用金）。
  - 在 `youth_action` 中新增：`investigate`（传 `playerId`，对当期报告中 1 名候选人启动 36 小时详细调查，跨期保留不被刷新冲走）、`end_investigation`（传 `playerId`，放弃正在进行的调查）；报告候选或已调查保留的候选人均可直接用 `youth_action` 的 `sign` 免费签入青训营（不占每周常规招募名额）。

初始免费 6 人，容量 8；每现实周提供 5 名固定候选人，可留 2 人，不累计名额。每 24 小时自动成长，离线补算；改方向从下个周期生效。正式比赛按开球顺序每周期最多计入 90 分钟，友谊赛和重复挑战不计。18 岁所在赛季结束停止成长。

临时征召加入一线队、继续青训，但不能制作或装备球员卡；征召与提拔后工资 100 金币/联赛轮。正式提拔不可逆，立即开放现有培养卡体系且不再占用青训营名额；原定青训基础 CA 成长目标会保留并继续按时间/比赛补齐直至满额，满一周后可挂牌或接受转会报价。正式提拔后可立即用 `release_player` 解约；`youth_action` 的 `release` 只用于尚在营的球员（含临时征召），不返资源、不补发青年。上下放保留体能和伤停。名单操作遵守比赛中与赛前锁阵限制。

### 球员卡

球员和球员卡是两种东西。球员是人：姓名、年龄、合同、`condition`（比赛体能）、`energy`（训练精力）、伤病和停赛都属于球员，换卡不会改变。球员卡是一轮培养的成果：属性、位置熟练度、性格、技能和培养路线球风烙印（`routeId`），生成后不再变化。

一轮培养结束时新卡自动进入库存 `state.cards`，换上之前球员继续用原来的卡；不处理培养结果也可以直接开始下一轮。每轮培养都从原始属性开始，卡和卡之间互不影响。

`state.roster[]` 的 `attrs`、`positions`、`skills`、`personality`、`routeId` / `routeName` / `routeEffect` 始终是当前装备的卡（或原始属性）的值，另有 `equippedCardId`（`null` 表示原始属性）和 `cardIds`。`state.cards[]` 每张卡有 `id`、`playerId`、`playerName`、`name`（当前显示名，未改名时为默认卡名）、`customName`（自定义改名，`null` 表示使用默认名）、`serial`（这名球员的第几张）、`routeId`、`routeName`、`routeEffect`、`ca`、可见主属性 `attrs`、`positions`、`detailedPositions`、`personality`、`skills`、`skillTiers`、`equipped`、`ownerInSquad`、`recycleLocked` 和 `recyclePoints`（不可回收时为 `null`）。

**培养路线球风烙印（`routeId`，见 `state.routes`）**：培养过程中通过三阶段剧情链锁定（共 6 条对称双分支链、12 条路线：外场传球 `safe_organization / through_passing`、防守 `hold_shape / press_hunt`、终结 `calm_finish / long_range`、边路 `wing_overdrive / pinpoint_cross`、支点 `target_pivot / power_shield`；门将专属 `shot_stopper / sweeper_keeper`，门将与外场剧情链严格隔离）。`routeId` **不占 4+2 技能槽**，随 `equip_card` / `confirm_training` 同步写入球员并在 2D 连续物理层与接触结算层提供专精加成与风格取舍（换回原始属性时清除，老存档读档自动回填）；阶段三还可选择额外学习该路线对应的银色实战技能。

- `equip_card` — 给球员换卡（同步切换属性、技能与 `routeId` 球风烙印），只能装备他自己的卡。比赛进行中不能换。换卡不会让阵容失效，新卡在当前位置熟练度低只是属性折损更多。
  - `playerId`
  - `cardId`: `state.cards[].id`；`null` 表示换回原始属性（同时清除 `routeId`）
- `delete_card` — 从库存删除一张卡；正在装备的卡不能删。回收和删除都不返还费用/培养点，区别是回收会增加 `state.trainingPoints`。
  - `cardId`
- `recycle_cards` — 回收未装备、未锁定且不在待处理培养结果中的卡，获得共享培养点（显示 CA 每 100 分 1 点，最低 1 点）。不可逆；已回收的卡不能再被旧存档写回。
  - `cardIds`: 非空且不重复的 `state.cards[].id` 数组
- `lock_card` — 锁定或解锁一张库存卡的回收状态；已装备的卡也可以提前上锁，挂牌出售成交时仍会销毁。
  - `cardId`
  - `locked`: 布尔值
- `rename_card` — 修改一张球员卡的自定义显示名；`name` 传空字符串恢复默认名，同一名球员名下不能重名。
  - `cardId`
  - `name`: 新卡名（字符串）

球员的 `traitId`、`traitName`、`traitEffect` 是特性及其效果说明。真实球星每人一个专属特性，随机球员用通用特性；特性属于球员本人，不随球员卡变化。

球员离队后他的卡仍留在库存（`ownerInSquad: false`），不能装备；他回队后可以继续使用。他离队时带走的是当时装备的那套属性。本队球员的 `marketValue` 以原始 CA 定底价，并结合本段效力期内最近赛季正式赛表现和最近 10 次正式赛出场评分浮动；新 AI 报价与系统挂牌建议价/挂牌上限均参考该动态身价（重新签回后会重置本段效力战绩起点）。`state.market.freeAgents[].price` 和买回价仍按原始属性定价，培养卡不直接计入。

任何球员都能被安排到任何位置，`set_lineup`、`set_auto_subs` 的定时规则和 `substitute` 都不受位置限制；没学过的位置熟练度为 0，属性按 60% 发挥，`state.lineupAnalysis.validation.warnings` 会提示。外场球员没有门将属性，踢门将几乎扑不到球。受伤和体力自动换人只选学过该位置的替补。

新课程的 `state.trainingSessions[]` 提供 `date`（下一时段的 week、day、dayLabel、slot）、`overseasCamp`（当前时段是否处于国外特训）、`options`（id、label、desc、stamina、group 和可选 parameters）、`lowMoodWeeks` 和 `exchangeMatches`。每周 7 天、每天两个时段：第 1 赛季 15 天（30 时段）、第 2 赛季 20 天（40 时段）、第 3 赛季起 25 天（50 时段）；**第 3 赛季起的第 3 周非比赛日（周二~周四、周六~周日）自动进入「国外特训」（`overseasCamp: true`），常规训练行动的主属性与隐藏属性基础成长 ×3**（交流赛、队内赛、随机事件、位置训练与恢复不翻倍）。周一上午强制 AI 交流赛，周五上午强制队内赛、下午强制休整（选项 id 仍是 `rest`，但不恢复体力），其余时段从每日随机选项（含休息）中选择。交流赛和队内赛不消耗训练体力。交流赛使用当前的首发、替补及已装备的属性，不使用培养中的成果；仅在执行时模拟产生结果，不改变联赛体能、伤病或赛程，也不受赛季伤病限制。组队行动共享比分，单独培养各自模拟。失利使参与该行动的球员下周一至周三正向属性成长减少 50%，包括设施、队友和事件成长；事件提示为基础值。固定比赛消耗至多 25 训练体力，不足时耗尽剩余体力而不中断课程。

旧课程训练请求：`{ "kind": "protection", "focus": "prevention" | "resilience" }` 用于伤病防护。独立 `inherit` 技能传承课已取消，新旧课程均不能执行；队友技能改为通过交流赛后的技能选择获取。预览不修改培养状态。

新课程中 `group: true` 的选项及旧课程的 `drill`、`combo`、`match` 可附加 `teammateIds: string[]`，选择同版本、同日程种子及同一行动次数的进行中培养队友同步训练；队友不可有待处理事件，所有参与者必须符合规则。无效 ID、重复或不符合条件的组会返回错误，不会静默忽略。预览使用相同的组验证，错误通过 `error` 返回；成功的 `plan.quality`（若有）包含 `label` 和 `multiplier`，收益仅展示可见主属性。执行后可通过各参与者的状态查看事件和进度。

事件提示按课程基础倍率换算，不包含设施或低落情绪影响。属性训练品质按球员与行动确定性判定：失败 ×0、一般 ×0.7、成功 ×1、大成功 ×1.3、完美成功 ×1.6。体力高于 30 时，投入共享培养点 0 / 10 / 20 / 30 点的大成功概率分别为 8% / 12% / 16% / 20%，完美概率分别为 1% / 2% / 3% / 5%；悟性金 / 彩各自对两项概率叠加 5 / 7 个百分点，只挤占普通成功。体力 ≥60 时一般概率为 0，低于 60 时随体力下降线性上升，至体力 0 时封顶 40%；体力 ≤30 时大成功和完美概率为 0，失败概率从体力 30 的 5% 升至体力 0 的 50%，其余为成功。每位其他队友提供每项原始主属性 +2，隐藏属性按比例缩放，设施加成另计。旧行动的 `drill`、`combo`、`match` 分别消耗 12、16、25 点课程体力；新课程每个选项公布消耗，固定比赛最多消耗 25，恢复加 30。课程体力与开始课程消耗的球员精力不同：`stamina = 100 - fatigue`。

行动次数、实际 `actionsTotal`、`stamina`、疲劳、待处理事件都在 `state.trainingSessions` 中。事件未处理时不能继续训练。`facilityLevels` 是开始课程时的设施快照，数值是**阶段**（1–25，每个等级 5 个阶段）；旧课程若没有快照则没有建筑加成。升级从下一次培养生效。主属性及其收益返回原始数值，基础范围 0–1500，每名球员每项主属性都有个人上限（`player.ceilings`），叠加俱乐部上限加成 `honors.clubCeilingBonus`（= 杯赛奖杯最高值 `cupCeilingBonus` + 成就独立叠加 `achievementCeilingBonus`，如联赛 5 连胜 +50 / 10 连胜 +100）及巅峰属性突破卡（单项 +100），统一受 2000 硬上限约束；培养到该项有效上限即停。隐藏属性当前值与精确上限不向 Agent 公开：新开的培养按球员星级与 FM/风格画像赋予差异化的个人隐藏属性上限（基础 26–40，外场球员的门将属性为 0），并随俱乐部奖杯/成就/教练与《上限突破》主属性上限加成按每 +100 联动 +1（仍受 40 硬上限约束）；本队球员的 `hiddenPotential` 与已完成球探报告的 `hiddenPotential` 仅提供定性的无形天赋评语与突出方向（不暴露隐藏数值）；开始于旧规则的课程沿用开训时的上限，已有属性和旧卡绝不倒扣。比赛中隐藏属性 20 点的基础评分降低 30%，35 点恢复到原 20 点的水平；新课程仅超过 20 的成长减半。事件选项提示列出未含设施加成的基础成长，实际成长还受上限影响。球场对所有属性提供额外成长，医疗对身体、青训对技术、心理辅导室对决断/团队合作/镇定、战术研究室对视野/预判/无球跑动/防守站位提供额外成长；球迷商店和赞助商只提高每轮余额收入，不再影响培养。每次行动或事件仅对基础成长为正的属性加成，并分两段独立判定：每个等级的第 5 阶段必定触发，等级内其余阶段的概率从该等级的下限线性上升（1 级 20%、2 级 50%、3 级 70%、4 级 80%、5 级 85% 起步，到该级第 5 阶段的 100%）。新球队从 1 级第 1 阶段开始，旧存档按原等级换算成阶段（1 级 = 第 5 阶段）。球场每级 +2，对应设施每级 +5；等级由阶段决定（第 1–5 阶段为 1 级，第 6–10 阶段为 2 级，以此类推）。例如医疗位于第 11 阶段（3 级第 1 阶段）时，有 70% 概率为每项符合条件的身体主属性额外 +15，球场另计；没触发就没有该设施加成。隐藏属性加成按 20/1500 缩放。休息、位置训练及无成长不加成；上限截断成长但不降低现有属性。进行中的旧课程保留开训时的隐藏属性上限。

### 球探

`state.scouting.levels` 给出 1–5 级球探的费用、耗时游戏日和隐藏属性最大误差；`state.scoutReports` 含进行中和已完成报告。考察其他球队/自由市场球员时立即扣费，到期前不返回位置、估计属性或星级；完成后返回 `estimatedAttrs`、`positions`、`detailedPositions`、`isGk` 和相对当前联赛的 `positionRatings`（明细位置、职责、评分、参照分和 0–5 星）。参照分 `reference` 是联赛同位置可比较球员评分的中位数；其中 `club` 来源（当前装备版本）对比当前联赛阵容，而 `transfer` / `market` 来源与球探外派（未培养原始版本）对比联赛同位置球员的基础原始版本；星级按评分百分位计算，每项附 `percentile`（0–100）及 `sampleSize`（同位置参照人数）。报告基于估计属性，联赛阵容变化可能改变星级；每个目标同一时刻只能有一份未完成报告，最多保存 500 份。自由市场目标会暂留市场，删除报告可能提前结束暂留。

- `start_scouting` — 委托球探考察其他球队或自由市场球员。`source`: `club`（考察装备版本）、`transfer`（考察可转会的原始版本）或 `market`；`clubId` 在 club/transfer 时必填。不能考察本队球员。
  - `playerId`
  - `source`
  - `level`: 1–5
  - `clubId?`: `source` 为 club/transfer 时必填，来自 `get_world` 的 `clubs[].id`
- `get_scout_reports` — 读取球探配置和全部可见报告，不写存档。
- `delete_scout_report` — 删除一份已完成的报告，不退费；进行中的报告不能删除。
  - `reportId`
- `start_scout_expedition` — 发起一次球探外派寻人，按位置与球探等级在外派完成后返回候选自由球员列表（`state.scoutExpeditions`）。
  - `position`: `"GK" | "CB" | "W" | "CM" | "ST"`（或细分位置）
  - `level`: 1–5
- `launch_scout_expedition_auction` — 将已完成外派报告中的指定候选球员放入全服自由市场开启竞拍（发掘者可直接参与竞拍）。
  - `expeditionId`
  - `playerId`
- `delete_scout_expedition` — 删除一份已完成的外派记录，不退费；进行中的外派不能删除。
  - `expeditionId`

### 经济与市场

`state.economy` 提供余额、球迷数、当前赛季球迷上限 `fanCap`（S4 起提至 500,000）、设施 `stage`（1–25）、`level`、`stageInLevel`、`growthChance`、`roundIncome` 及 `upgradeCost`（球场额外返回 `homeOnly: true` 与 `homeAtmosphereRating`）、S6 专项训练综合体 `positionComplex`（解锁状态、施工队 `activeJob` 与五座专项馆等级/下级费用与工期/里程碑）以及 S6 买方转会税费摘要 `transferTax`（本季市场净花费 `seasonNetSpend`、联赛免税额 `seasonAllowance`、剩余免税额 `remainingAllowance`、超额附加税率 `surtaxRate` 及印花税/免签签字费分档）；`state.market.freeAgents` 和 `state.market.listings` 提供价格及经过可见字段过滤的球员信息（全服自由市场每日北京时间 22:30 刷新）。市场是**本地 NPC 市场，不是跨账号交易**；赛季结束后不能新挂牌。每轮收入 = 1500 + 联赛转播分成 + 球迷 × 2 + 各设施收入（按阶段比例并随球迷最多放大 4 倍；其中**球场门票仅联赛主场发放**），另有每球 500 和胜场奖金（1000 + 球迷数 35%）；友谊赛与 PvE 挑战赛不计常规轮次收入或涨粉。S6 起联赛排名奖金差距收窄、门票按联赛级别设有效人数上限，星联杯跨级对决门票收入归低级别球队。联赛与杯赛中，主队按球场阶段在 2D 引擎获得微弱主场氛围加成（LV1 约 +15 至 LV5 满级约 +45 主属性有效值）。

- `upgrade_facility` — `facilityId`: `stadium`、`academy`、`medical`、`psychology`、`tactics`、`shop`、`sponsor`、`analytics`（运动科学实验室，S4 起）或 `weather`（全天候训练基地，S5 起）。第 2 赛季起优先消耗董事会本季独立发放的「设施预算」，用完或不足时自动用俱乐部余额补足（设施预算不与转会预算/工资帽互通）。
- `upgrade_position_complex` — **绿茵专项训练综合体扩建**：`wing`: `st`（锋线）/ `cb`（防线）/ `cm`（中场）/ `w`（两翼）/ `gk`（门将，S6 起）/ `conditioning`（体能与恢复科学馆，S8 起），每座最高 20 级、每 5 级解锁一项里程碑。默认 1 支施工队（最多可解锁至 3 支并行施工不同场馆），直接消耗俱乐部现金，不使用普通设施预算，也不占 FFP 工资帽；效果体现在场上处理球/体能恢复表现，不直接提高面板属性。
- `unlock_position_builder` — 无参数：消耗俱乐部现金永久解锁额外施工队（第 2 支 300 万、第 3 支 500 万，上限 3 支；当前数量与费用见 `state.economy.positionComplex.builders / nextBuilderCost / activeJobs`）。
- `club_staff_action` — **S7 俱乐部教练组管理**（开放状态、四大席位在任教练 `slots`、当季候选市场 `market` 与生效加成 `activeBonuses` 见 `state.staff`；费用直接走俱乐部现金，不占 FFP 球员薪资帽，联机校验竞拍占用金）：
  - `staffAction: "hire"` + `candidateId`：签约当季市场候选教练（一次性支付签约费 + 首季年薪；若该席位已有教练需先解约）。
  - `staffAction: "renew"` + `role`（`"assistant_coach"` | `"chief_scout"` | `"physio_director"` | `"negotiation_director"`）：为在任教练续约 1 赛季（支付 1 季年薪，剩余合同上限 3 赛季）。
  - `staffAction: "dismiss"` + `role`：解约在任教练（按剩余赛季年薪的 30% 支付违约金）。
- `sponsor_bounty_action` — **S7 赞助商短期悬赏**（S7 起在第 `3 / 9 / 15 / 21 / 27 / 33` 轮触发 2 选 1 短期合约，达成赢取金币与球迷、失败不扣现金；状态与待选邀约见 `state.sponsorBounty`）：
  - `bountyAction: "accept"` + `offerId`：接取指定悬赏合约（同时仅可进行 1 份）。
  - `bountyAction: "decline"`：婉拒本期全部悬赏邀约。
- **S7 宿敌与德比档案**（只读，见 `state.rivalries` 及赛程 `derby` 字段）：包含经典德比与跨季争冠/杯赛淘汰/挖角形成的动态宿敌，德比战享有主场门票与胜场涨粉加成，并自动标注在下场赛程与 `get_world_club.derby` 中。
- `board_choose_ambition` — 选择或切换董事会赛季目标档位。`state.board` 包含 `confidence`（信任度 15–100）、`lastGrade`（上季评级 `S/A/B/C/D`）、`active`（第 2 赛季起激活）、`ambitiousLocked` / `ambitiousLockReason`（`confidence < 45` 或 `lastGrade` 为 `C`/`D` 时锁定「野心档」）、`inTrustCrisis`（`confidence < 40` 进入信任危机，下季停发全部独立转会与设施预算并大幅压低基础工资帽）、`current`（当季目标、考核重心 `focus` 与 `leagueWeight`/`cupWeight`/`cupBonusMultiplier`、星联杯实时进度 `crossCupStage` 与荣誉加分 `crossCupBonus`、剩余转会/设施预算、有效工资帽、商业帽加成、滑块区间 `sliderBounds` 与 `canSwitchAmbition`）、`pendingChoice`、`pendingFocus`、`offseasonPreview` 与历年 `history`（含 `focus` 与星联杯荣誉加分记录 `crossCupActual` / `crossCupBonus`；星联杯仅加分不扣分）。
  - `ambition`: `"safe"`（稳妥档，预算 0.85× / 工资帽 0.90×）| `"expected"`（基准推荐档，1.00×）| `"ambitious"`（野心档，预算 1.25× / 工资帽 1.12×，奖金更高但失利扣更多信任度；信任度 `< 45` 或上季 `C/D` 级时禁止选择）
  - `focus?`: `"balanced"`（均衡 70/30）| `"league"`（联赛优先 85/15）| `"cup"`（杯赛优先 50/50），可选同步设置考核重心
  - `scope?`: `"offseason"`（休赛期预选下赛季）| `"current"`（开季第 1–6 轮切换本季档位，按差额补退预算与余额）
  - `tier?`: `"division1"` | `"division2"` | `"champions"`，升级杯未决（`offseasonPreview.confirmed === false`）时可分别为 `division1`（若升级）和 `division2`（若留级）各预选一套，换季自动按实际级别生效
  - `lock?`: 布尔值，开季第 1–6 轮传 `true` 可提前锁定本季目标
- `board_choose_focus` — 选择或切换董事会考核重心（调整联赛与杯赛评分权重，不改变预算与工资帽；休赛期或开季第 1–6 轮可调，第 7 轮或锁档后自动锁定）：
  - `focus`: `"balanced"`（默认：联赛 70% / 本级杯赛 30% / 星联杯 ×1.00）| `"league"`（联赛优先：联赛 85% / 本级杯赛 15% / 星联杯 ×0.80）| `"cup"`（杯赛优先：联赛 50% / 本级杯赛 50% / 星联杯 ×1.25）
  - `scope?`: `"offseason"` | `"current"`
  - `tier?`: `"division1"` | `"division2"` | `"champions"`
- `board_adjust_budget` — 转会预算 ↔ 每轮基础工资帽双向滑块（严格按 38:1 换算，绝不触碰独立设施预算；**S5 起全级别联赛（冠联 / 精英 / 先锋）薪资帽统一归口 FFP，旧董事会硬工资帽与该滑块停用**，S2–S4 照常可用）：
  - `transferDelta`: 安全整数；正值表示将富余工资帽转为转会预算（下限为初始工资帽 50% 及当前全队工资需求），负值表示将转会预算转为工资帽（不得动用领先竞拍占用资金）。
- `board_extra_budget` — 无参数：第 2 赛季起当董事会信任度 `≥ 70`、无 `ffpTaxArrears` / `transferDebtArrears` 欠款且俱乐部现金流满足最低健康门槛时，每赛季可申请 1 次额外转会预算。
- `state.ffp`：`enforced` 表示本季本级别是否执行 FFP。S5 起全级别联赛（冠联 75 万 / 甲级 35 万 / 先锋 20 万）与正式赛季杯赛统一启用 FFP 计帽、注册、智能配卡和降帽整改（门将身价、周薪与 FFP 按等效 CA 对等计算；仅冠联设扣分与四档禁令，甲级/先锋为缓冲奢侈税不扣分不禁买），S1–S4 调用会返回未启用错误。`totalCapHit / capLimit` 是注册计帽额与软帽，`luxuryTax / revCutRate` 为过渡和宽限减免前的税与扣成；`forecast` 是下一未结算轮的试算，含 `round`、`luxuryTax`（预计应缴）、`revCutRate`（实际扣成比例）、`taxFactor`、`graceUsed`、`violationPointsAdded`（档位新增点数，不含欠税追罚）；`strongestPreview` 预估全队穿戴库存最高 CA 卡时的 FFP 档位与影响。未启用或赛季结束时为 `null`。
- `ffp_set_registration` — `registeredIds: string[]`（最多 25 名成年非本队青训；加本队青训与 U20 后至少 18 人，覆盖联赛大名单）。本队青训与 U20（20 岁及以下）自动具备联赛资格，不占 25 人名额，仍计帽，至多 4 名正式提拔的忠臣青训享 50% 减免。成年非免额不超过 25 人时全员自动注册。开季第 1–6 轮、半程冬窗第 19–24 轮及欠税应急期可自由调整；窗口结束后仅可补录空位或替换伤停 ≥ 4 轮的球员。
- `ffp_auto_cards` — `targetLimit?`（默认当前级别 FFP 软帽：`champions 750,000` / `division1 350,000`）：按 4 轮滚动峰值与阵容位置优先把高计帽替补/轮换换穿低 CA 库存卡或退回原始属性（**不销毁任何库存卡**）。
- `ffp_compliance_reset` — `playerIds?`：先换好低 CA 卡，再提交清除指定球员的近 4 轮峰值。省略时只锁定受到历史峰值影响的球员；锁定期 6 轮，期间不能换回更高 CA 卡。每季最多 2 次，不清除已产生的税款或扣分。
- `ffp_pay_arrears` — 无参数：余额充足时一次性缴清 `state.economy.ffpTaxArrears`，解除 FFP 欠税转会禁令并清零连续欠税计数。长期拖欠 FFP 税款会持续拉低全队满意度并在每轮扣减运营现金直至触发欠薪（余额不为负）。
- `pay_transfer_debt_arrears` — 无参数：余额充足时一次性还清 `state.economy.transferDebtArrears`（换季分期/强制买断欠款），立即解除买人与额外预算限制。
- `pay_wage_arrears` — 无参数：补发全部欠薪。每轮结束发工资时先补以前的欠薪再发本轮的，余额不够的部分记在 `state.economy.wageArrears`。**欠薪期间球员在比赛里所有属性减半（只发挥 50%）并快速拉低全队满意度**，联机按开球前 30 分钟锁定时的状态算。余额必须够一次还清；下次发薪时余额够也会先自动补发。
- `bid_free_agent` — `playerId`、`amount`：竞拍自由球员或全服其他玩家的俱乐部市场挂牌。自由市场全服共用，`market.freeAgents[].price` 是这名球员现在至少要出的价。自由球星第一个出价开始 **60 分钟**倒计时，俱乐部市场挂牌首次出价后倒计时收窄至 **2 小时**；**最后 10 分钟内**有人跟价则重置倒计时至 10 分钟；每次跟价至少加 5%，**买方免手续费（0%）**。领先出价占用余额，`market.auctions` 列出进行中的竞拍与俱乐部挂牌（含 `hasBids`、`bidsCount`、`isClubListing`、`sellerClubName`、`askingPrice`、`sellerIsYou`），`market.recentDeals` 为最近成交/流拍记录。
- `proxy_bid_free_agent` — `playerId`、`maxBid`：代理自动竞拍自由球员或玩家俱乐部市场挂牌（0% 手续费）。按 `maxBid` 冻结心理上限并仅以当前最低所需领先价代拍，有人超越时自动跟拍直至上限。
- `direct_sign_free_agent` — `playerId`：对无竞拍冲突的普通自由球员按 `1.0x` 基准身价 0% 手续费直签入队。
- `list_player_market` — **联机全服俱乐部市场挂牌**：`playerId`、可选 `askingPrice`（别名 `price`，须在球员动态身价 80%–150% 区间内，省略默认 100% 身价）。挂牌公开展示 **24 小时**，全服玩家俱乐部与 AI 俱乐部均可出价或代理封顶；首次出价后锁定不可撤回并收窄至 **2 小时**成交（最后 10 分钟加价顺延 10 分钟）；卖方成交扣除 8% 团结税，通过市场买入的球员 **48 小时**内不可再次挂牌。
- `cancel_player_market_listing` — `playerId`：撤回本队在全服市场的俱乐部挂牌（仅在尚无任何球队出价前可撤回）。
- `list_player` / `cancel_listing` — 单机本地市场挂牌与取消挂牌（联机请使用 `list_player_market` / `cancel_player_market_listing`）。
- `transfer_intel` — `teamId`、`playerId`：FM 转会探价与意愿询问，返回目标俱乐部放人底线、心理要价、FPP 折价情况及球员期望周薪/签字费/违约金/目标定位。
- `transfer_negotiate` — FM 两阶段结构化确定性转会谈判（支持现金首付 + 最多 2 季分期 + 浮动奖金 + 二次分成 + 最多 2 人互换）：
  - `stage`: `"club"`（阶段 1 谈俱乐部，含耐心槽、锁字段 `lockedFields` 与还盘）| `"player"`（阶段 2 谈个人合同条款，满足即 100% 成交，不再随机拒签）
  - `teamId`、`playerId`、`sessionId?`、`structured?`（`{ upfront, installments?, addOns?, sellOnProfitPct?, swapPlayerIds? }`）、`offer?`（纯现金简版）、`lockedFields?`、`answers?`（`{ goal, role, wage?, signingFee?, releaseClause?, years? }`）
- `trigger_release_clause` — `teamId`、`playerId`：对合同含有效解约金（或触发降级解约条款）的球员全额直通支付，跳过阶段 1 直接进入阶段 2 个人合同谈判。
- `sign_bosman` — `teamId`、`playerId`：第 20 轮起对年满 23 岁且合同在本赛季末到期的 AI 球员发起 0 转会费博斯曼预签，下赛季初免签入队（首季 38 轮内禁倒卖给 AI 套现）。
- `offer_player_out` — `playerId`、`askingPrice?`、`quickClear?`：主动向全服需求匹配的 AI 俱乐部推荐出售本队球员，触发 0–3 份可触发微型竞价战的报价（成交扣除 8% 团结税，永久销毁对应卡片与青训忠臣资格）。
- `offer_bidwar` — `offerId`：已有待处理 AI 报价时按同价推荐给其他竞逐俱乐部以引爆 3%–8% 微型竞价战。
- `counter_offer` — `offerId`、`structured`：对收到的待处理 AI 纯现金报价还盘（最多 2 轮，支持首付+分期+二次分成；含 `swapPlayer` 的「球员互换 + 现金」报价不可还盘；AI 按有界上限即时接受/反还盘/撤回）。
- `set_transfer_status` — `playerId`、`status`（`"open"` | `"not-for-sale"` | `"listed"` | `"loan-listed"`）、`askingPrice?`、`autoRejectBelow?`：设置球员 4 档转会状态与自动拒绝底线，球员照常留在阵容出场培养（注：若球员因承诺违约导致关系彻底破裂罢赛，系统会自动按原始身价 **80%** 强制挂牌，撤回转会申请前不可改为非卖品或抬价）。
- `resolve_office_dialog` — `choice`（`"renew"` | `"set-asking"` | `"hard-reject"`）、`askingPrice?`：处理高价报价被拒引发的办公室对话（加薪续约免打扰 / 安抚设定心理标价 / 强硬挽留触发 4 小时短暂不满）。
- `loan_action` — 双向租借与先租后买系统：
  - `loanAction`: `"loan-in"`（向 AI 租入）| `"loan-out"`（向 AI 租出，上限 3 人，青训回归保持 50% FFP 忠臣减免）| `"buy-option"`（行使买断条款）| `"recall"`（召回无租借费的可召回外租球员）
  - 对应参数：`teamId?`、`playerId?`、`agreementId?`、`wageShare?`（`0.5 | 0.75 | 1`）、`promisedRole?`（`"star" | "first-team" | "rotation"`）、`futureFee?`、`mandatoryBuy?`
- `preview_signing` / `sign_club_player` — 旧版单轮 AI 报价预览与签约（继续兼容，新逻辑推荐使用 `transfer_intel` + `transfer_negotiate`；AI 球队实行双核非卖品保护：最多 1 名未满 24 岁真实新星 + 1 名未满 34 岁核心主力真实球星，青训球员不占保护名额，阵容人数或门将不足时暂不可谈并通过 `blocked` 返回原因）。
- **S6 买方转会税费与免签签字费**（状态见 `state.economy.transferTax`）：单笔买人成交价超出 300 万部分收超额累进印花税（300–800 万 8%、800–1500 万 15%、>1500 万 22%）；单季交易市场净花费（买人现金支出 − 卖人实收现金，不含税款）超过联赛免税额（先锋 600 万 / 精英 1200 万 / 冠联 2000 万）后，超出部分加收 **18%** 附加税；博斯曼免签与自由市场签约对基础等效 CA > 250 的球员收取硬性签字费（251–275 为基础身价 10%、≥276 为 20%）。
- `respond_offer` — `offerId`、`accept`（布尔）、可选 `markNotForSale`（布尔，拒绝时顺手设为非卖品）：回复 AI 俱乐部给你球员的报价（`state.transferOffers` 里 `status: "pending"` 的；存在位置冗余的 AI 俱乐部还可能提出带 `swapPlayer` 字段的**「冗余球员 + 现金补差」互换报价**，`swapPlayer` 含对方球员 `playerId / playerName / position / age / baseCa / value`）。AI 俱乐部按实际阵型补足两套阵容，每轮最多向单个玩家发送 1 份新报价、收件箱待处理上限 3 份、同一球员同时最多 1 份，且不会向非卖品、48 小时拒绝保护期内或正处于不满状态的球员报价。接受：纯现金为球员转走、钱立即到账，互换报价为双方原子互换并结算现金差额（扣 8% 团结税），阵容至少保留 18 人，正在培养的球员要等培养结束。拒绝（或 24 小时过期）：该球员进入 48 小时保护期，且同一家 AI 本赛季不再重复询价同一人；仅**超高价报价**（`high: true`，合估 `amount + swapPlayer.value` 轮换/替补不低于身价 1.6 倍、主力不低于 1.8 倍）被拒或过期才会触发短暂**不满** 4 小时，期间精力恢复降至 50%（球员的 `unhappy` 有截止时间和原因）。
- `set_not_for_sale` — `playerId`、`notForSale`（布尔）：将指定球员标记或取消「非卖品」，标记后 AI 俱乐部不再对其发起报价（`roster[].notForSale` 可查看当前状态）。
- `set_auto_renew` — `playerId`、`autoRenew`（布尔）：开启（默认）或关闭指定球员的「到期自动续约」（`roster[].autoRenew` 与 `roster[].contract.autoRenew` 可查看）。开启时合同到期将按常规条件（3–5 年）自动续约并避免被 AI 博斯曼免签挖角；关闭后到期进入自由市场。
- AI 俱乐部买人名额随赛季开放：S1–S3 每队每季最多 5 人，S4 每队最多 10 人，**S5 起半程 10 人、全季 20 人，且每队每日最多买进 3 人**（竞拍赢下、直接签自由球员、从其他 AI 挖人均计入；你从 AI 买人或挂牌卖给 AI 的紧急补人不占普通买人上限）。联机时 AI 也会按需对自由球员与玩家挂牌出价。
- `renew_contract` — `playerId`、可选 `years`（3–5 年，从当前赛季起算且须晚于原到期赛季；省略时按球员要求年限续约）：续约或提前续约；每次续约按当前工资、能力成长与年限要求渐进加薪，可先查看球员 `renewal` 字段了解要求年限、薪资与涨幅；返回新合同。
- `release_player` — `playerId`：解约一线队球员并送入自由市场。青训球员正式提拔后无需等待即可解约；7 天限制仍适用于挂牌和接受转会报价。比赛中不能解约，解约后须保留至少 18 人及合法阵容。

### 比赛

- `start_league` — 仅用于本地单机的手动开赛。联机接口始终拒绝：联赛开球前 30 分钟锁定完整快照，服务器逐场提前计算，开球后按现实时间“直播” 10 分钟（期间 `state.activeMatch` 与 `get_match` 均返回该场直播状态，且在第 85 分钟前支持调用 `match_shout` 触发实时重算；换人与战术心态仍须赛前配置），比分在开球 10 分钟后统一公布。
- `get_match` — 不传 `matchId` 读取当前比赛（比分、90 分钟显示时钟、统计、场上球员、替补、战术、最近事件和截至当前的 `commentary`）；传 `matchId` 读取完整记录 `record`、基础复盘建议 `review`、**首席助教三句话诊断 `assistantDiagnosis`**（按优先级提炼 Top 3 败因/胜因与改进建议）以及**关键高光时间轴锚点 `highlights`**（标注进球、红牌、点球、绝佳机会与临场变阵时刻；`play_match` 与 `advance_match` 终场结果同样返回这两项）。
- `advance_match` — 适用于友谊赛、巅峰之路与传奇挑战：按步推进（默认 1 步），终场时自动结算。联赛调用会报错。新引擎（`rulesVersion = 4`）一步约等于 1 个模拟秒（整场 900 步）；旧存档里进行中的 v3 比赛一步是一个动作。
  - `steps?`
- `set_auto_shout` — 开关赛前「自动喊话」兜底：`{ "action": "set_auto_shout", "enabled": true }`（也可在 `set_lineup` 的 `lineup.autoShout` 中一并设置；赛前 30 分钟锁阵容后不可改）。开启后，离线或未观赛的联赛/杯赛会在关键节点自动按局势触发最稳妥的情绪喊话。
- `match_shout` — **场边情绪喊话（FM27 8 种情绪喊话，全模式可用：含友谊赛 / 巅峰之路 / 传奇挑战 / 离线联赛，以及联机 10 分钟直播中的联赛与赛季杯赛）**：
  - 请求体：`{ "action": "match_shout", "kind": "encourage", "targetPlayerId": "p001" }`（省略 `targetPlayerId` 为全队喊话；传入球员 ID 或带主客前缀的 `onPitch[].id` 为单人点名喊话）。
  - 8 种 `kind`（详见 `state.shoutKinds` 与 `activeMatch.shouts.availableKinds`）：`encourage`（鼓励）、`praise`（表扬）、`demand_more`（要求更多）、`fire_up`（点燃斗志）、`focus`（保持专注）、`calm_down`（冷静下来）、`no_pressure`（卸下包袱）、`berate`（严厉斥责）。
  - 规则：全场最多 6 次、12 比赛分钟冷却、单次情绪持续 15 比赛分钟、**不消耗教练暂停**；按球员性格、实时评分、比分、黄牌与当前情绪产生**有正有负**的真实反馈（喊对明显提振关键状态，喊错可能困惑/受压/低落）。
  - **联机正式赛直播实时重算**：联赛与赛季杯赛在 10 分钟直播的第 85 分钟前均可调用 `match_shout`，服务器把带逻辑时间戳的指令写入该场比赛并立即高优重算后半场，通过 SSE 同步双方观战时间线，保证与 10 分钟后公布的最终比分、战报和积分榜 100% 一致；85 分钟后锁止。
  - 状态查看：`activeMatch.shouts` 返回剩余次数、冷却时间、`canShout`、历史助教反馈 `history` 与联机 `liveShouts`；`activeMatch.onPitch[]` 返回每位球员的实时 `rating`、`yellowCards` 与当前情绪 `mood`。
- `set_match_tactics` — 用于进行中的友谊赛 / 巅峰之路 / 传奇挑战或升级前仍在进行的旧版联赛；新的联机队列比赛不能在锁定后修改。比赛中选择战术心态：`{ "action": "set_match_tactics", "mentality": "attack" }`（全体进攻）、`"balanced"`（均衡）或 `"defend"`（全体防守）。赛中不接受任意五维战术对象；赛前仍可设置完整战术。全体进攻使用直传、快速、高防线、高压；均衡使用均衡方向、混合传球、正常节奏、中防线和中等逼抢；全体防守使用短传、慢节奏、低防线、低压，场上非门将球员的整体站位也会相应前压或后撤。均衡是固定预设，并非恢复自定义的赛前战术。`activeMatch.mentality` 为当前心态，`null` 表示还在使用赛前战术。
- `set_match_auto_subs` — 在进行中的比赛里实时更新本场自动换人设置（`plan` 结构同 `set_auto_subs`，校验对象为当前场上球员与可用替补席；可选 `syncDefault: true` 同步更新 `state.autoSubs`）。
- `substitute` — 进行中的友谊赛 / 巅峰之路 / 传奇挑战（以及升级前仍在进行的旧版联赛）手动换人，与自动换人共用 5 次；新的联机队列比赛请在锁定前设置自动换人。
  - `outId`、`inId`：`get_match` 返回的带主客前缀的比赛球员 ID。
- `coach_pause` — 适用于友谊赛、巅峰之路与传奇挑战：使用一次教练暂停，返回当前比赛。联赛不可暂停。
- `start_friendly` — 和本分区 AI 球队开始一场友谊赛（挑战页）。
  - `teamId`: 来自 `state.teams[].id`
- `start_world_friendly` — 和全服任意一支球队开始友谊赛（世界页「约战」），对手名单由服务器给出，可以约其他教练执教的球队。
  - `clubId`: 来自 `get_world` 的 `clubs[].id`
- `play_match` — 适用于已有进行中的友谊赛、巅峰之路或传奇挑战：立即模拟至终场并结算（自动更新巅峰通关、里程碑奖励、突破卡与传奇技能书掉落）。联赛不能跳过。
- `simulate_round` — 本地单机只模拟本轮 AI 比赛；联机接口拒绝调用，全服比赛只由后台队列处理。

### 巅峰之路与传奇挑战（PvE）

`state.pve` 返回巅峰之路摘要（`peak.cleared`、`nextStage`、`totalStages`、`previewThroughStage`、`peak.endless`（`unlocked`、`fixedStages`、`highestCleared`、`highestChallenged`、`currentChapter`、`chapterSize`、`caCap`）、`dailyLimit`、`dailyAttempts`、`breakthroughCards`、`reward50Ready`、`reward50`、`currentStageDef`）与传奇挑战摘要（`legends.total`、`beaten`、`dailyLimit`、`dailyAttempts`、`records`）。PvE 比赛默认全队满体能开球，不消耗联赛体能、不产生赛后伤停；开赛后可通过 `advance_match` / `set_match_tactics` / `set_match_auto_subs` / `substitute` / `coach_pause` / `play_match` 推进并结算，赛果记入 `challengeHistory`。

- `get_pve` — 只读。返回可预览的固定关卡、当前进度附近的无尽关卡（含 `tactics`、`note`、球场环境 `environment`（场地/天气/风向风速/环境摘要/推荐适应技能 `adaptationSkill`）与 221+ 关教练场上加成 `coachBonus`），以及全部历史传奇强队（含 SS / SSS 档位与首胜外观）与个人战绩。全明星奖励可领取时附带 `reward50Candidates`。巅峰预览上限由 `peak.previewThroughStage` 给出，为下一章最后一关。可预览的首通外观在 `reward.kit` 显示，SS / SSS 传奇首胜外观在 `firstWinKit` 显示。
  - `stage?`：查询单关对手（含 `tactics`、`note`、`environment` 与名单），超出预览上限时返回 `400`。过去已开放的关卡仍可查询。
  - `legendId?`：查询传奇对手阵容。
- `start_peak_challenge` — 开启一场巅峰之路比赛（淘汰制，平局自动点球决胜；每日上限 10 次，北京时间 00:00 重置）。仅可挑战已通关关卡或当前下一关（`stage <= cleared + 1`）；首次通关自动发放关卡金币/球迷奖励、属性突破卡及 80–100 关巅峰技能书。第 100 关首通后进入无尽之路：101 关起不设上限，`stage` 可为任意不小于 1 的整数（`101–200` 每关首通 200 球迷、`201` 起每关 20 球迷），对手按关卡号确定性生成并附带球场环境效果。
  - `stage?`: `1+` 正整数（1–100 固定关，101 起无尽之路），省略时默认挑战下一未通关关卡（`cleared + 1`）
- `start_legend_challenge` — 与一支历史传奇强队开赛（允许平局；战胜对应强队可概率掉落该队专属传奇技能书；每个现实自然日限挑战 20 次，北京时间 00:00 重置，开赛即消耗）。
  - `legendId`: 来自 `get_pve` 的 `legends.teams[].id`（例如 `"barcelona-2010-11"`）
- `use_peak_breakthrough` — 消耗 1 张巅峰属性突破卡，把指定球员一项主属性的个人上限 +100（不超过 2000 硬上限；每名球员每项主属性最多突破 2 次，与商店属性突破书共享上限；且所有上限奖励单项合计封顶 +500；如该球员正在培养，同步提升本轮候选上限）。
  - `playerId`
  - `attr`: 该球员的主属性英文名（外场：`passing / shooting / dribbling / tackling / strength / speed / acceleration`；门将：`reflexes / handling / rushing / oneOnOne / passing / composure`）
- `claim_peak_reward` — 通关巅峰之路第 50 关后，从全明星阵容中任选 1 人入队（需阵容未满 30 人且队内无重复模板）。
  - `templateId`: 来自 `get_pve` 的 `peak.reward50Candidates[].templateId`
- `tour_action` — **S6 单人挑战「传奇超级联赛」与「单场演练」**（当前解锁进度、10 支传奇豪门槽位 `clubs`、赛程积分 `superLeague` / `sparring`、进行中节点 `live` 与乐观版本 `revision` 见 `state.pve.tours`；全部使用报名时的 23 人阵容副本，不影响联赛体能与伤停）：
  - 请求体放在 `tour` 对象内：`{ mode: "superLeague" | "sparring", type: "begin" | "lineup" | "play" | "quit", ... }`（可选 `season` / `revision`，联机省略时服务端自动取当前值）。
  - `begin`：正式赛（击败全部 10 支 SSS 传奇后解锁，每季 1 次）传 `players`（23 人大名单，至少 2 名门将）；单场演练（`mode: "sparring"`）另传 `slot` 选择传奇对手，不消耗正式次数。
  - `lineup`：调整赛前阵型 `formation`、风格 `style`、计划 `plan`、首发 11 人 `lineup` 及定位球主罚 `corner / penalty / freeKick`。
  - `play`：联机异步推进比赛（支持 `segment: true` 在第 30′ / 60′ 节点暂停并传 `mentality`、`out`、`sub` 临场调整）。
  - `quit`：提前结束当前挑战。

### 赛季活动（S8 绿茵变异大乱斗 / S7 每日赛事预测 / S6 绿茵牌局 / S5 02 经典国家队杯 / S4 星秀轮抽杯 / S3 十二码之夜）

第 3 赛季起开放赛季活动，状态在 `state.seasonEvents` 返回：
- **S8 起开放「绿茵变异大乱斗」（`featuredMode: "mutation_brawl"`，`seasonEvents.mutationBrawl`）**：每赛季 3 期、每期 8 队 × 4 轮不重复积分乱斗（第 1–3 轮单词条，第 4 轮物理场地 + 规则计分双词条叠加；完全隔离主俱乐部资产与体能；S8 起同时关闭 S7 每日赛事预测）。动作全部通过 `season_event_action`（参数放在 `event` 对象内）：
  - `brawl_start_period` — 开启新一期乱斗并锁定种子（每季最多 3 期）。
  - `brawl_choose_archetype` — 开局 3 选 1 荒诞流派队（`archetypeId`: `"sky_fortress" | "artillery" | "lightning" | "iron_press" | "tiki_scalpel"`）。
  - `brawl_pick_ringer` — 赛间先看下轮词条，再 3 选 1 招变异奇兵（`templateId`，可选 `dropPlayerId`）。
  - `brawl_set_lineup` — 调整 18 人活动阵容与战术（可选 `formationId` / `tacticalStyle` / `autoRecommend: true` / `swapPlayerIds: [idA, idB]` / `lineup`）。
  - `brawl_sim_round` — 快速模拟本轮乱斗并结算积分与高光赏金。
  - `brawl_live_start` — 开启本轮 2D 实时观赛（可用 `advance_match` / `match_shout` / `play_match` 推进结算）。
  - `brawl_abandon_period` — 显式放弃当前未完赛期次。
  - `brawl_claim_book` — 达到 `2×B` 或 `1×A/S` 后领取彩书二选一（`bookId`: `"lg_super_long_shot"` | `"lg_bicycle"`；两本全有折算 300 点）。
- **S7 限时活动「每日赛事预测」（`seasonEvents.matchPrediction`，仅 S7 开放，S8 起关闭）**：每日白昼档（14:00，13:30 封盘）与夜场档（22:00，21:30 封盘）两期纯 AI 焦点战竞猜，每期从冠军/精英/先锋各精选 1 场势均力敌对阵（共 3 场），支持胜平负（必选）+ 总进球区间（`0-1` / `2-3` / `4+`，可选）双维度及 3 档单场注码（`0` 免费档 / `50,000` 轻注 / `150,000` 重注；存在欠薪、FFP 欠税或转会分期欠款时仅可使用免费档；不计入 FFP 收入预扣）。三场全中或六项全中额外发放金币、商店点券、青训招募刷新券及限定称号。
  - `get_match_predictions` — 只读。返回本赛季近期盘口 `slates`（每场赔率、排名、近况、赛前简报、封盘时间 `lockAt` 及已结算赛果）、己方预测单 `tickets`、命中统计 `stats`、欠款限制 `freeOnlyReason` 及联机全服神预测榜 `leaderboard`。
  - `submit_match_prediction` — 封盘前提交或修改预测单：`slateId`、`picks: [{ matchId, outcome: "home" | "draw" | "away", goalsBand?: "0-1" | "2-3" | "4+", stake: 0 | 50000 | 150000 }]`（1–3 场，联机校验竞拍占用金）。
- **S6 起开放「绿茵牌局」（`featuredMode: "pitch_cards"`，`seasonEvents.pitchCards`）**：异步 6 回合三路（左 0 / 中 1 / 右 2）同时翻牌卡牌天梯，与俱乐部体力伤停完全隔离。`seasonEvents.pitchCards.state` 返回卡组、收藏、卡包、牌尘、MMR/段位（D–S）、每日免费包与胜场包进度、防守战报、上局战报 `lastSummary` 及当前对局 `activeMatch`（含三路实时战力 `laneScores`、己方手牌明细 `player.handCards`、对手分段 `opponentMmr` 与是否真人牌组 `opponentIsHuman`；**防作弊原则：`activeMatch.opponent` 仅返回手牌/牌库张数与已翻开牌，绝不泄露对手未亮出手牌**）。
  - 只读查询：
    - `get_pitch_cards_leaderboard` — 返回当前赛季全服所有真实玩家的实时天梯排名（`totalPlayers`、`activePlayers`、`myRank`、`entries[]`）。
    - `get_pitch_cards_catalog` — 返回全部卡牌的 `id / name / type / pos / rarity / cost / power / effect / desc / maxCopies / craftCost / dustRefund` 与抽卡概率。
  - 操作全部通过 `season_event_action`（参数放在 `event` 对象内）：
    - `pitch_cards_claim_daily_packs` — 领取每日 1 包免费卡包。
    - `pitch_cards_open_pack` — 开包（可选 `count`，1–10，默认 1；溢出重复卡自动转牌尘）。
    - `pitch_cards_craft_card` — 消耗牌尘定向合成指定 `cardId`。
    - `pitch_cards_save_deck` — 保存 20 张卡组（`cards: string[20]`，可选 `deckName`、`coachStyle: "high_press" | "park_bus" | "balanced"`；同名上限 2 张）。
    - `pitch_cards_start` — 开启一局对决（`mode: "ranked" | "practice"`；`ranked` 模式严格按天梯分自动随机匹配并优先全服真人牌组、`preferredOpponentId` 仅 `practice` 模式生效；赛后自动回写防守战报且绝不扣防守方 MMR）。
    - `pitch_cards_move` — 出牌/撤回/结束本回合翻牌：`move: { type: "play_card" | "undo" | "end_turn", matchId, round, pendingCount, handIndex?, zone?: 0 | 1 | 2 }`。
    - `pitch_cards_forfeit` — 认输结束当前对局。
    - `pitch_cards_dismiss_match` — 清理已结束对局的结算画面（保留 `lastSummary`；进行中的对局不可清理）。
    - `pitch_cards_claim_book` — 达到条件后领取自选赛季彩书（`bookId` 来自 `seasonEvents.pitchCards.rewardBooks[].id`）。
- **S5 起开放「02 经典国家队杯」（`seasonEvents.classic`）**：8 支 2002 经典国家队模板（`bra / ita / chn / esp / por / arg / eng / ger`）公平纯战术 32 队分桌赛（3 轮小组赛 + 16 强至决赛共 7 轮，含固定球场环境 `environments` 与六档名次奖励）：
  - `get_classic_cup` — 只读。返回当前赛季经典国家队杯的报名窗口 `canEnroll`、是否可调阵 `canEdit`、各轮开球时间 `kickoffs` 与环境 `environments`、己方球队/体能/伤停 `own`、小组积分榜 `standings`、赛程 `table` 及下场对手公开阵容 `opponent`。
  - `classic_cup_action` — 执行报名或提交活动独立阵容：
    - `cupAction: "enroll"`：传 `templateId`（8 队之一）与可选 `expected`（乐观版本 `own.entry.lineage`），截止前可换队。
    - `cupAction: "lineup"`：传 `lineup`（球员 ID 来自 `get_classic_cup.own.team.players[].id`，支持阵型/战术风格/十二项指令/比赛计划/备选战术/行动偏好/自动喊话）、可选 `autoSubs` 与可选 `expected`；开赛前 30 分钟锁阵。
    - `cupAction: "play_round"`：仅单机模式可推进已到期轮次。
  - 完赛领奖：调用 `season_event_action`，传 `{ "event": { "action": "classic_claim_reward", "seasonIndex": 5 } }`（支持跨赛季补领历史未领奖励，未领赛季见 `state.seasonEvents.classic.unclaimedSeasons`）。
- **S4 当季主推 TCG 轮抽「星秀轮抽杯」**（`featuredMode: "draft"`，包含当季主题池、每日挑战次数 `dailyQuota`、8 席名次奖励表 `draftRankRewards`、前二自选主题彩书 `draftRewardBooks` 及当前轮抽进度 `draft`；**防作弊原则：`draft.currentPack` 仅暴露玩家当前手上的卡包与可见主属性，绝不泄露隐藏属性、其余 AI 席位手牌或未开启第 2 轮卡包**）。

- `season_event_action` — 参数放在 `event` 对象内：
  - `classic_claim_reward` — 领取指定赛季（可选 `seasonIndex`，省略默认当前赛季）已完赛的经典国家队杯名次奖励（冠军含唯一彩书《同袍之志》）。
  - `draft_start` — 开启或重开一轮星秀轮抽（每赛季首次免费，之后消耗今日活动次数）；可选 `themeId`: `"all_star" | "u20_storm" | "veteran_masters" | "specialists"`。
  - `draft_pick` — 从 `state.seasonEvents.draft.currentPack` 挑选 1 张球员卡（共 2 轮 × 10 选 = 20 人）；必填 `cardId`。
  - `draft_lineup` — 轮抽完成后调整 20 人临时阵容：可选 `formationId`、`mentality`（`"attack" | "balanced" | "defend"`）、`autoBest`（布尔值）或 `swapPlayerIds: [idA, idB]`。
  - `draft_sim_round` — 立即模拟当前整轮瑞士轮（共 4 轮，含玩家比赛的完整战报）。
  - `draft_live_start` — 启动玩家本轮瑞士轮的 2D 实时比赛（支持 `advance_match` / `match_shout` / `set_match_tactics` / `substitute` / `play_match` 推进并自动结算本轮瑞士轮）。
  - `draft_claim_reward` — 完成 4 轮瑞士轮后按最终名次领取金币、商店点数（刷出更高名次可补领差额）；前 2 名首次领奖需传 `bookId` 自选 1 本主题彩书（来自 `state.seasonEvents.draftRewardBooks[].id`）。
  - S3 点球活动动作（仅当 `featuredMode === "penalty"` 时开放）：`start_stage` / `clear_stage`（`mode: "penalty"`, `stage: 1–9`, `playerId`）、`claim_book`（`mode: "penalty"`, `bookId?`）。

`get_state` / `get_player` 的球员 `injuryUntil` 是预计恢复的 Unix 毫秒时间戳，`null` 表示当前没有伤病；易伤倾向的数值不公开。伤病由比赛对抗产生，基础恢复期为现实 2–120 小时（大多数为 2–10 小时），防护技能和医疗设施可缩短新伤病恢复时间，伤病属于球员本人，换卡不变，联赛、友谊赛和 AI 对局均会应用。`get_match` 的 `injured` 包含赛前未恢复的伤病和本场新伤；带伤上场的有效能力降低 30%，可手动换入伤员或用受伤自动换人尝试将其换下。本场开始时的伤病状态保持到终场。伤病不会影响训练精力、培养行动、培养收益或球员卡属性。旧比赛记录不会被追溯为伤病。

新比赛的完整战报 `record.playerStats` 额外包含射正 `shotsOnTarget`、预期进球 `xg`、创造机会 `chancesCreated`、机会转化 `chancesConverted`、预期助攻 `xa`、抢断尝试 `tackleAttempts`、扑救 `saves` 和游戏估算的赛后评分 `rating`。旧战报及更新前已开始的比赛可能缺少这些字段；缺省表示未知，不是零。计算口径见 [球员表现统计](player-performance.md)。

`commentary` 是按 `seq` 排序的已发生播报，每条含 90 分钟显示时钟、类型、文字、该时刻常规比分，以及（进入点球大战后）`shootoutScore`。多次读取时可用 `seq` 去重。一次 `advance_match` 可能产生多条；比赛结束后从结果的 `record.commentary`，或用 `get_match(matchId)` 获取完整记录。`recentLog` 的射门事件包含 `shotChance`（机会类型、基础射正、保底、上限、距离/角度/压力/封堵），`ratings` 包含最终射正、射正后进球、终结和门将评分。`goalDetails` 记录常规比赛进球（含机会类型 `chance`）：射门位置 `origin`（主队进攻方向为 x 增大，客队相反）、距离、左右脚或头球、射门方式、比赛情境和入球区域 `target`；入球区域左/右以进攻方为视角，不包含点球大战。

联赛每天固定 6 轮：北京时间（UTC+8）02:00 / 06:00 / 10:00 / 14:00 / 18:00 / 22:00 开赛（每 4 小时一轮），一个赛季 38 轮共 6 天 8 小时，常规赛结束后有 16 小时的赛后休整（整 7 天一赛季）；S6 起**星联杯固定优先 12:00 / 00:00**、**传奇杯优先 08:00 / 16:00 / 20:00**、其余常规杯赛优先 12:00 / 20:00，档期不足时按各自备选时段顺延；联赛不顺延。`state.season.currentFixture` 和赛程里的 `kickoffAt` 是开赛时间（Unix 毫秒），S6 起 `environment` 附带气温 `temperature` 与档位 `temperatureBand`（严寒/偏冷/适宜/炎热/酷暑），`state.season.awardRace` / `state.season.honours` 实时返回金球奖、最佳新人（U21）、金靴、助攻王、金手套、最佳教练与赛季最佳阵容评选进度及定榜结果。开球前 30 分钟，服务器持久化双方阵容、职责、战术、自动换人、自动喊话与球员属性/状态快照；低优先级单任务子进程提前计算，结果不外发。开球后比赛直播 10 分钟（浏览器按现实时钟播放 2D 画面，Agent 可通过 `get_state.activeMatch` / `get_match` 查看实时局势并在第 85 分钟前调用 `match_shout` 触发服务器实时重算后半场），开球 10 分钟后比分、积分榜和战报全服统一公布。之后的培养、换卡或转会不会改变本场已锁定的输入，也不会被发布时的旧快照覆盖。关闭网页或断开 Agent 不影响队列；重启复用已保存的输入和结果，未完成任务用原快照继续。读取 `GET /api/agent/state` 查看公布后的比分，再从 `matchHistory` 的 `id` 调用 `get_match(matchId)`。双方教练看到的是同一个任务、同一份比分；提前计算期间不会泄露伤病、停赛或出场记录。友谊赛保留手动推进与跳过。

**赛季杯赛**：`state.seasonCups` / `get_world.seasonCups` 提供各正式赛季杯赛的已公开签表、小组积分榜、赛程及已公布比赛的射手、助攻和精简个人统计；未来赛果不会提前下发。跨级杯名为「星联杯」；常规 4 项杯赛冠军提供俱乐部主属性上限加成（社区 +100 / 联盟 +150 / 冠军 +200 / 星联 +250），**多项奖杯上限唯一生效、只取最高值不叠加**，但与成就上限（如联赛 5 连胜 +50 / 10 连胜 +100，各项独立叠加）互不冲突、直接相加（统一封顶 2000）。常规赛第 38 轮全部结束后，**「升级杯」（`id: "promotion"`）**自动在 16 小时赛后休整期内分轮排期并纳入 `seasonCups`（赛前 30 分钟锁阵、2D 实时直播与复盘，不发放金币，视赛区规模决出 3 或 6 支先锋联赛球队升入精英联赛，可通过 `promotedIds` 读取已锁定升级球队）。第 2 赛季起新增 16 队「传奇杯」（上赛季冠军联赛最终前 4 + 12 支真实历史最强俱乐部，一俱乐部一支，首发 CA 1300–1600，ID 以 `lcup-` 为前缀，可通过 `GET /api/world/club?id=lcup-...` 查看完整名单）：开季即完成分组，赛程从第 5 轮起一直延续至赛季结束前（决赛固定于周六 18:00 压轴举行，结束后即视为赛季结束并全员回满体力），采用欧冠赛制——4 组 × 4 队单循环小组赛（3 轮，允许平局，不发参赛金币）+ 各组前 2 名晋级 8 强（1/4 决赛与半决赛主客场两回合按总比分决胜、总比分战平于次回合点球，决赛单场决胜；淘汰赛每轮发放一次参赛金，冠军另获 3,000,000 金币；**首次夺冠不叠加主属性上限，改为发放唯一彩书《传奇之星》（`lg_legend_star:rainbow`）**——培养前带入书槽（第 1–2 赛季 4 格、第 3 赛季起 5 格）之一即全程生效、不占球员实战技能槽，每次常规行动 10% 独立触发彩色事件，从 2 项随机未满上限主属性中二选一直接 +100，每轮最多 3 次）。`state.honors` 返回俱乐部 `trophies`、奖杯上限 `cupCeilingBonus`、成就上限 `achievementCeilingBonus`、合计俱乐部上限 `clubCeilingBonus`、已领取的 `cupCeilingClaims` 和杯赛金币账本 `seasonCupGoldClaims`。

`state.lineupAnalysis.starters[]` 的 `detailedPosition` 是该战术槽对应的细分位置，`proficiency` 按该细分位置熟练度计算；`state.formations[].slots[]` 也返回 `detailedPosition`。`state.lineupAnalysis.matchup` 返回与战术页相同的被克制阵容和建议（`formation`、`style`、`reason`、`advice`）；阵容无效时为 `null`。

**升降级、赛区重排与常规杯赛资格**：精英联赛双区各区第 1 名直升冠军联赛，两区第 2 名于赛后休整期进行主客场两回合「精英升级附加赛」（`d1-promotion`）决出第 3 个升级名额；单区赛制才是前 3 名直升。冠军联赛后 3 名降入精英联赛，精英联赛每区后 3 名降入先锋联赛。**S5 起每赛季开赛前**，同级别多赛区（精英双区与先锋各区）会按球队最佳 11 人 CA 降序蛇形重新均衡分配，且每赛季各联赛双循环赛程均独立随机配对。四项常规杯赛以全服第 6 轮完整积分榜为准：冠军杯为冠军联赛全员；联盟杯单区全员、双区各取前 16；星联杯为冠军联赛全员，加精英单区前 8 或双区各前 4，再加先锋 4 队；社区杯在先锋不超过 4 区时各区取前 8，超过 4 区时按全先锋总榜取前 32。正式参赛名单为 `seasonCups.cups[].entrants`，具体轮次见 `rounds[].fixtures` 与 `rounds[].byes`。

星联杯签表若含 `crossFormatVersion: 1`，采用 8 组 × 4 队单循环，组内前两名进 16 强；16 强、8 强、半决赛主客场两回合按总比分决胜，决赛单场。总比分或单场决赛常规时间战平时先加时，仍平再踢点球。小组赛无参赛金，两回合只发一次参赛金。缺少版本字段的已排定星联杯仍走原赛制；以实际签表为准。

**联赛技能书掉落**：比赛公布时，服务器为每支真人执教的球队独立判定（AI 球队不参与）：双方所有上场球员每人掉落概率 = 5% × 上场分钟 / 90，命中后从该球员技能中随机一项、按其技能档位（最高封顶金色，彩虹技能掉落为金书，保留球员身上彩技的唯一性）转为技能书放入 `state.legendBooks`；库存已有同档或更高档的同技能书不会再掉，不设每场上限（11 人制满场期望约 1 本）。随机数由比赛种子 + 比赛 ID + 球队决定，可重放、不受刷新影响。`matchHistory[].bookDrops` 列出本场掉落（`playerName`、`side`、`id`、`tier`、`minutes`、`key`、`name`），无掉落时为空数组。基础技能书也可在 `set_training_books` 中配置，门槛为对应单项属性（主属性 银 600 / 金 750 / 彩 900，隐藏属性 银 8 / 金 11 / 彩 14）。

### 全服世界

- `get_world` — 读取全服快照，和世界页 / 球队详情一致：`ownClubId`、`clubs[]`（`id`、`name`、`tier`、`conference`、`managed` 是否有教练执教、`superAi` 是否为 S6 超级 AI 名帅俱乐部、`tycoon` 是否处于 S7 顶级财团入驻期、`rating` RANK、`players` 公开名单、电脑球队的 `facilities`）以及 `divisions[]`（各分区 `round`、`table`、`fixtures`）。只读。
- `get_world_club` — 只读，按 `clubId` 单独读取全服任意一支球队（含其他教练或 AI/超级 AI 球队）的完整公开名单、风格烙印进度、阵型、RANK、AI 设施、成就、S7 财团状态 `tycoon`、与本队德比关系 `derby` 及公开名人堂 `hallOfFame`，适合轻量侦察对手。
- `get_chat` — 只读，返回最新最多 50 条全服聊天消息：教练 `username`、俱乐部 `clubId` / `clubName`、正文 `text`、时间戳 `at`，以及可选的分享卡片 `share`、提及 `mentions`；小助手的站内跳转和球队链接以 `[[nav:页面ID|标题]]`、`[[club:球队ID|名称]]` 标记写在 `text` 中。
- `send_chat` — 发送全服聊天文字或分享卡片（受发言间隔限制）：
  - `text?`：最多 200 字（自动折叠换行）；不传 `share` 时必填非空，传 `share` 时可省略或留空（服务器自动配默认分享文案）。可在正文写 `@球队名`，完整队名后接空格或标点；`mentions` 由服务端解析为球队名和收件账号 ID，不接受客户端自填。写 `@小助手 问题` 可以公开提问；附上战报、首发或战术卡片时可请求分析。回复异步进入聊天记录。每个账号最近 10 分钟内最多提问 10 次，超额时聊天消息仍发送，但响应会附 `assistantNotice`。
  - `share?`：`{ "kind": "card", "cardId": "..." }`（来自 `state.cards[].id`）、`{ "kind": "match", "recordId": "..." }`（来自 `state.matchHistory[].id` 或 `challengeHistory[].id`）或 `{ "kind": "goal", "recordId": "...", "goalIndex": 0 }`（对应战报 `goalDetails` 下标）。也支持 `facilities`（设施）、`book`（单本，需 `bookId` 和 `tier`）、`books`（书库）、`tactics`（可选 `presetId`，省略分享当前战术）、`lineup`（首发）、`honors`（俱乐部荣誉）、`peak`（巅峰之路进度）、`best-xi`（每日最佳阵容，需 `tier: "division2" | "division1" | "champions"`）、`achievement`（单项成就，需 `achievementId`）、`youth`（在营球员，需 `playerId`）和 `performance`（本队球员数据，需 `playerId`、`period: "season" | "career"`、`competition: "all" | "league" | "cup"`）。服务器从本账号已保存数据提取公开快照，不接受自填卡片内容；生涯数据只包含仍保留的战报。
- `get_spectate_list` — 只读，列出当前正在直播或即将开球的含真人参赛正式杯赛（纯 AI 对阵不开放观战）。
- `get_spectate_state` — 只读，按服务端当前时间读取指定杯赛直播的防剧透比分、解说、统计与近期弹幕。
  - `matchId`（来自 `get_spectate_list`）、可选增量游标 `sinceRev` / `sinceLog` / `sinceCommentary` / `sinceFrame`。
- `send_spectate_danmaku` — 向正在直播中的含真人参赛杯赛观战房间发送纯文本弹幕（1–40 字，受频率限制）。
  - `matchId`、`text`。
- `rename_club` — `name`：联机时修改俱乐部名字。最多 8 个字（按字符算），去掉首尾空格；不能和全服任何其他球队重名（AI 球队或其他教练的球队，比较时忽略大小写和空格）；比赛进行中不能改。改名后全服看到的都是新名字。普通存档保存不能修改俱乐部名字。
球队只能在注册时选择，注册完成后不能换队，Agent 也不能例外。注册前可用 `GET /api/registration/clubs` 预览可接管的先锋联赛球队及连续两个完整赛季无人上线后释放的各级别球队名单，在 `POST /api/register` 中传入 `clubId` 确认；旧的 `choose_club` 操作与 `/api/world/choose-club` 接口均返回错误。注册只继承球队已经存在的全服战绩及已锁定比赛，不重算历史，不增加注册准备期，正式联赛固定在北京时间 02:00 / 06:00 / 10:00 / 14:00 / 18:00 / 22:00 开球。

## 4. 推荐流程

1. `GET /api/agent/state`。
2. 用 `auto_lineup` 或 `set_lineup` 确定首发和战术，并按需用 `set_auto_subs` 设置下场自动换人；`state.lineupAnalysis` 有合法性和位置折损。
3. 对精力足够的球员 `start_training`，每次先用 `preview_training` 看收益，再 `training_action`；遇到事件用 `training_event_choice`；最后 `confirm_training`。想一次培养多名球员或多轮时，直接用 `run_batch_training`。
4. 联机联赛与赛季杯赛开赛前 30 分钟锁定完整比赛快照，后台提前计算，开球后进入 10 分钟直播、到点统一公布；要在锁定前排好阵容、装备好球员卡并设置 `set_auto_subs` / `set_auto_shout`，直播期间（第 85 分钟前）可通过 `get_match` 关注局势并调用 `match_shout` 临场喊话触发重算，赛后从 `matchHistory` / `get_match` 看结果。单机可以 `start_league` 手动开赛。友谊赛、巅峰之路（`start_peak_challenge`）与传奇挑战（`start_legend_challenge`）随时可开，并可用 `advance_match` / `match_shout` / `play_match` 推进结算。
5. 用 `get_match` 看完整记录和复盘，及时用 `claim_achievement` 领取已达成的成就奖励。
6. 重复 1–5，直到赛季结束。

## 5. MCP

本仓库自带 stdio MCP 服务 `mcp/index.ts`（实现见 `mcp/server.ts`），与上面的联机 HTTP 动作保持 100% 同步（含 **S7 新增** `get_match_predictions`、`submit_match_prediction`、`club_staff_action`、`sponsor_bounty_action`、`set_youth_scout_region`，以及 `upgrade_position_complex`、`set_chemistry_locks`、`hall_of_fame_action`、`tour_action`、`list_player_market`、`cancel_player_market_listing`、`set_set_pieces`、`select_style_imprint`、`get_player_satisfaction`、`resolve_satisfaction_dialogue`、`get_classic_cup`、`classic_cup_action`、`get_world_club`、`save_training_book_preset`、`delete_training_book_preset`、`apply_training_book_preset`、`set_batch_training_books`、`season_event_action`（含 S6 绿茵牌局全部 9 项动作）、`buy_shop_item`、`heal_minor_injury`、`use_pro_medical_team`、`set_shirt_numbers`、`equip_club_cosmetics`、`set_player_display_position`、`get_spectate_list`、`get_spectate_state`、`send_spectate_danmaku`、`match_shout`、`set_auto_shout`、`claim_achievement`、`save_lineup_preset`、`apply_lineup_preset`、`board_choose_ambition`、`board_choose_focus`、`board_adjust_budget`、`board_extra_budget`、`ffp_set_registration`、`ffp_auto_cards`、`ffp_compliance_reset`、`ffp_pay_arrears`、`proxy_bid_free_agent`、`direct_sign_free_agent`、`transfer_intel`、`transfer_negotiate`、`trigger_release_clause`、`sign_bosman`、`offer_player_out`、`offer_bidwar`、`counter_offer`、`set_transfer_status`、`resolve_office_dialog`、`loan_action`、`get_world`、`get_pve`、`start_peak_challenge`（支持 101+ 无尽之路）、`start_legend_challenge`、`use_peak_breakthrough`、`use_attr_breakthrough_book`、`claim_peak_reward`、`preview_signing`、`sign_club_player`、`release_player`、`run_auto_training`、`run_batch_training`、`start_scouting`、`get_scout_reports`、`recycle_cards`、`lock_card`、`rename_card`、`get_chat`、`send_chat`、`set_match_auto_subs` 等；已废弃的 `choose_club` 与单机专用 `buy_free_agent` 不注册），另有只读工具 `get_state`、`get_docs` 及文档资源 `fm://agent-api.md`。

```bash
FM_AGENT_TOKEN=fm_... FM_SERVER=http://127.0.0.1:8787 npm run mcp
```

Claude Desktop / Cursor 配置示例：

```json
{
  "mcpServers": {
    "fm": {
      "command": "npx",
      "args": ["tsx", "/home/jeb/code/fm/mcp/index.ts"],
      "env": {
        "FM_AGENT_TOKEN": "fm_...",
        "FM_SERVER": "http://127.0.0.1:8787"
      }
    }
  }
}
```
