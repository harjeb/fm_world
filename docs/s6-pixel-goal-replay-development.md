# S6 像素进球动画与生成器｜开发文档

> v1.0 · 2026-12-14 · 内部开发评审稿 · [视觉设计与色板](s6-pixel-goal-replay-design.md)
>
> 当前交付为设计和验证样例。下文以「现有」标注已核对的代码行为，新增接口、交互、参数、性能预算和上线范围均为建议，尚未实现。

**首版体验**　从复盘的「进球详情」点一粒球，直接看到这次配合、触球、门将反应和入网。暂停在触球瞬间，切到侧面检查是左脚、右脚还是头球。换成掌机色板再看一次，比分、球员和动作时机不变。整个过程不需要 WebGL 或完整比赛录像。

[交付范围](#scope) · [播放器](#player) · [现有接口](#existing) · [数据与时间](#data) · [画面实现](#visual) · [轨迹与直播](#trace) · [生成器与分享](#studio) · [性能与发布](#release) · [任务与验收](#acceptance) · [可复现实例](#fixture)

<a id="scope"></a>

## 1. 交付范围与不变量

| 阶段 | 玩家能做什么 | 进入下一步的条件 |
|---|---|---|
| M1 内部样片 | 在固定场景看抽射、冲顶、扑救，停在任一帧检查动作 | 240×135 下能看清触球、球路、门将和主客队，重复采样一致 |
| M2 S6 首版 | 从已公布战报逐球看或连播，打开轻量工作台调色、换机位、慢放、逐帧 | 六类有依据的高光可播，缺数据安全退出，手机和原有播放器回归通过 |
| M3a 赛后轨迹 | 有可用轨迹时看真实走位前奏，再看门前特写 | 同球匹配、换边、换人、分块与中圈重置测试通过 |
| M3b 直播小窗 | 自选在进球已经播到后看短重演，随时跳过 | 无提前揭晓、重复弹窗、指挥遮挡和比赛时钟干扰 |
| M4 可选扩展 | 独立动作工作台、本机出图、聊天卡片本地重演 | 与真实战报明确区分，导出有上限，分享沿用现有权限 |

- **开放**　建议在当前赛季 `(game.world?.seasonIndex ?? game.season.index) >= 6` 且对应功能开关打开时开放。与[挑战页](../src/ui/screens/challenge.ts)的赛季口径一致。S6 可以看仍持有的旧战报。S5 及以前隐藏入口，动作处理也复核，不展示预告。
- **比赛只读**　像素功能不调用引擎推进、判定、随机流、存档、发奖和比赛提交。关闭全部开关后，文字、2D、3D、聊天原按钮照常工作。无新货币、次数、养成加成或比赛规则。
- **数据最少化**　M1–M2 只读已有战报，不引入新接口、表、存档字段、轨迹录制或美术资产下载。M3 复用既有已授权数据，M4 的自由创作只在本地处理。暂不做整场像素观战、点球大战逐罚重演、视频上传。
- **诚实标识**　「战报重演」说明球路、配角与动作按战报合成。「2D 走位 + 战报特写」说明只有前奏用了轨迹。「自由创作」不附正式比赛身份。缺失的进球、助攻、球员或比分不得由画面反推。

<a id="player"></a>

## 2. 播放器与工作台

### 2.1 入口和首屏

在[复盘页](../src/ui/screens/review.ts)的 `renderRecord` 标题区增加「像素高光」，与「3D 高光剧场」并列。把 `renderGoals` 的「3D 特写」列改为「重演与分享」，每行保留「3D 重演」「分享」，新增「像素动画」。入口只在满足第 1 节条件时改动，窄屏按钮可换行。没有 2D 重看也能用。

以[附录首球](#fixture)为例，以下是球到门线前的窗口。上方为比赛时间，进度条下方为本镜时间。

```text
像素高光        1 / 6       战报重演          [关闭]
主队  0 — 0  客队        21:01        #48  彼得·巴比奇
┌────────────────────────────────────────────┐
│                                            │
│           16:9 像素球场 · 斜角转播            │
│                                            │
└────────────────────────────────────────────┘
布鲁诺·努内斯 助攻 · 左脚射门
━━━━━━●━━━━━━━━┆━━━━┆━━━━━━━━━━━━━━━━━━  0.52 / 3.84 s
             触球  结果
[上一镜] [暂停] [重播] [下一镜]   [1×] [连播 开]
[斜角转播 ▾] [荧光绿 ▾] [工作台 ▾]
[21:01 进球] [28:16 扑救] [29:31 进球] …
```

- 标题入口从第一条可播事件开始，默认连播一次，到末镜停住。逐球入口通过 `data-record` 和 `data-goal-index` 精确定位，默认单镜。只有一镜时禁用前后切换与连播。
- 显示主客顺序、事件时刻、来源、可靠的球员信息。长队名可省略并提供完整可访问名称。比分放在画布外，球场内只短暂显示结果字样，避免中文小字糊成点。当前镜头栏不提前展示终场比分。
- 「工作台」展开分辨率、逐帧、跳至触球、跳至结果、描边预览、拖尾、扫描线与恢复默认。战报模式锁定人选、比分、落点、动作和时间线。切画质、机位或主题时保持当前时刻、暂停状态和所选进球。
- 桌面用居中原生 `<dialog>`，挂在 `body` 避免页面局部重绘销毁画布。手机竖屏先放球场和核心控制，其他选项折叠，横屏允许控制区独立滚动。按钮触区建议至少 44×44 CSS px，适配安全区，关闭按钮始终可达。

### 2.2 操作状态与退出

| 状态或输入 | 行为 |
|---|---|
| 打开 | 立即显示可取消的加载状态。依次确认记录、补齐详情、加载模块、核对目标。重复点击合并，改点另一球只执行最后一次选择 |
| 首帧成功 | 沿用 3D 入口的互斥规则，2D 正播放才调 `toggleReplay2D()`，文字正播放才调 `stopReplay()`。保留原游标，退出后保持暂停。加载失败不打断原播放 |
| 播放与暂停 | 空格切换，支持 0.25×、0.5×、1×。暂停停止请求新帧。上一镜、下一镜和镜头列表按可播顺序切换，重播只重置本镜时间 |
| 拖动与步进 | 拖动时暂停并即时预览，松手恢复拖动前状态。左右键或步进按钮每次移动 1/30 秒并暂停。跳至触球、结果对齐精确时间点 |
| 播完 | 连播开启且还有下一镜时从下一镜零秒继续，否则停在末帧。末帧点播放从本镜重播，不循环整场 |
| 退到后台 | 手动播放器自动暂停，返回后由玩家继续。直播小窗直接关闭，不补播积压事件 |
| 关闭或换页 | Escape、关闭按钮、换记录、切账号、退出复盘、进入强制比赛、开关失效走同一幂等清理路径，焦点返回触发按钮或当前页标题 |

实现时维护一个会话编号和一个活动实例。每个异步返回后检查编号、账号、页面和记录 ID。清理时使旧编号失效，取消 rAF、事件监听、观察器和可取消任务，释放图像缓冲、下载 URL、滚动锁和弹窗。共享的战报请求可以完成，过期结果不得打开旧窗口。不可从每帧回调触发全页 `render()`。

键盘只在弹窗有焦点时接管快捷键，按钮、滑杆和下拉框保留原生操作。提供文本形式的事件摘要与带标签的进度条，读屏仅在切镜或结果变化时播报一次。遵从 `prefers-reduced-motion`，初始停在首帧，连播和直播自动弹出关闭，关闭镜头震动、顿帧、闪烁和拖尾，可主动播放或逐帧。

### 2.3 空态与故障文案

| 情形 | 玩家看到的处理 |
|---|---|
| 精简战报未取回 | 「正在加载战报…」可取消。失败提示「战报明细暂时不可用」，提供重试和返回 |
| 已确认无可用事件 | 「本场没有可重演的镜头」保留文字复盘。0:0 有可靠扑救时照常播放 |
| 指定下标无效或记录变化 | 「找不到这粒进球，请返回战报重新选择」不默认跳第一球 |
| 个别片段损坏 | 单球入口提示本球不可用，整场列表跳过坏片段并提示缺失数量 |
| 轨迹不可用 | 使用「战报重演」，不阻塞播放器，不反复弹错误 |
| 模块加载或 Canvas 初始化失败 | 「像素动画暂时不可用」可重试或返回。保留入场前的播放器与战报状态 |

<a id="existing"></a>

## 3. 现有代码与接入点

| 现有代码 | 依赖与需要补的工作 |
|---|---|
| [战报生成](../src/game/match/setup.ts) · [类型](../src/game/types.ts) | `createMatchRecord` 从 `entry.goal` 建立 `goalDetails`，补身高、背号、外观。关键事件保留 `save`，常规白名单不含 `miss`，中框只在输入明确时出镜 |
| [应用事件分发](../src/ui/app.ts) · [联机](../src/online.ts) | 新增 `open-pixel-replay`，参考 `open-highlight-3d`。复用 `loadMatchRecordOnline` 的缓存与同 ID 请求合并，再用 `applyLoadedMatchRecords` 更新已有列表。像素模块用动态导入 |
| [复盘记录](../src/ui/screens/review.ts) | `reviewRecords()` 汇集联赛、挑战、`game.tours?.records`。将页面现有去重选择提为共用查询，按同一规则取最新、同时间优先完整的记录。联机补档缓存当前只回填联赛和挑战，优先用请求返回的完整记录 |
| [高光纯逻辑](../src/game/highlight-3d.ts) | 复用 `buildHighlight3DClipsFromRecord` 与 `sampleHighlight3DFrame`。只将已验证片段送往像素适配层。无需引入模型或再判一次射门 |
| [3D 界面](../src/ui/highlight-3d.ts) · [外观](../src/game/appearance.ts) | `poseActorRig` 是私有函数，直接操作模型。只参考关节节奏，用纯数学计算像素骨架。像素模块禁止运行时引入 3D 界面、`three`、模型加载器和训练场样式 |
| [点球参数](../src/game/penalty/practice.ts) · [球网](../src/game/penalty/net.ts) | 读取球门尺寸、球半径、手套平面、`Impact`、`ripple`。剧本帧已有门将姿势、球与撞网点，避免重复模拟 |
| [2D 复盘](../src/ui/replay-2d.ts) · [联机接口](../server/app.ts) | `hasReplay2D` 表示能尝试重看。当前 2D 用开球状态恢复引擎，`fetchMatchReplay` 还可能返回 `liveTraceRev`。赛后可另取已授权的轨迹元数据和块，不假定固定保留天数 |
| [比赛画面](../src/ui/pes-pitch.ts) · [轨迹](../src/game/pes/trace.ts) | M3b 只观察 `noteTraceEvents`、`noteEvents` 处理到的新事件，独立维护小窗，不改 `pv` 的时钟、游标和事件消费逻辑 |
| [聊天快照](../src/game/chat.ts) · [聊天卡](../src/ui/screens/chat.ts) | M4 只读现有 `ChatSharedMatch`、`ChatSharedGoalClip`，不给聊天消息新增帧、录像或私有比赛状态 |

<a id="data"></a>

## 4. 战报适配与时间线

### 4.1 数据流和接口草案

```text
完整战报 / 公开分享 → 校验事件、身份、比分 → 有序片段 PixelClip[]
                                               ↓
                        可选的轨迹前奏 → 按本镜秒数采样 PixelScene
                                               ↓
                   动作与骨架 → 相机投影 → 索引色缓冲 → ImageData
                                               ├→ Canvas + DOM 记分条
                                               └→ 本地导出
```

以下为拟新增边界。类型名 `Vec3`、`Impact`、`Highlight3DClip`、`Highlight3DFrame`、`ActorPose3D`、`MatchRecord` 和 `PublicClubCosmetics` 沿用现有定义。UI 只提供输入和播放时间，采样函数不读当前游戏全局对象。

```ts
type Side = 'home' | 'away'
type Score = Readonly<Record<Side, number>>
type PixelKits = { home: string; away: string; homeCosmetics?: PublicClubCosmetics; awayCosmetics?: PublicClubCosmetics }
type PixelClip = {
  key: string
  source: 'record' | 'shared' | 'live'
  goalIndex?: number                   // 源数组下标，可为 0
  eventSeq?: number                    // 仅来自可核实的日志
  timeLabel: string                    // 比赛时钟或分享卡原文
  script: Highlight3DClip
  scores?: { before: Score; after: Score }
  intro?: ReadonlyArray<IntroSample>    // M3，末帧与剧本切点对齐
  scriptInSec: number                  // 全剧本为 0
  contactSec: number
  resultSec: number
  totalSec: number
}
type FieldActor = {
  key: string
  side: Side
  heightCm: number
  appearanceId?: string
  number?: number
  pose: ActorPose3D
}
type IntroSample = { sec: number; ball: Vec3; actors: FieldActor[] }
type PixelScene = {
  ball: Vec3
  trail: Vec3[]
  actors: FieldActor[]
  keeper?: Highlight3DFrame['keeperPose']
  netHit: Impact | null
  sinceResult: number
  outcome?: Highlight3DClip['outcome']
  score?: Score
}
type PixelPlaylist = { clips: PixelClip[]; skipped: number }
declare function buildPixelPlaylist(record: MatchRecord, kits: PixelKits): PixelPlaylist
declare function samplePixelScene(clip: PixelClip, tSec: number): PixelScene
```

`actors` 只含可见人，剧本门将单列，轨迹中的门将按场上角色绘制，任何帧只有一个防守门将。骨架层还可从当前片段取 `bodyPart`、角色绑定与主客纹样。索引数组是渲染器私有的可复用内存，测试或导出需保留某帧时才复制。

### 4.2 片段选择

1. **进球**　校验 `goalDetails` 的主客、时钟、球员、有限坐标、距离及枚举。校验后再调用合成器，传入的关键事件和球员统计同样需排除损坏条目。用通过校验的数据副本构建剧本，保留「有效数组下标 → 原下标」映射。提取 `c.isGoal && c.goalIndex !== undefined`，还原原下标后以 `record.id + '/g/' + goalIndex` 标识。不要以 `clips[goalIndex]` 选球，扑救可能插在两粒进球之间。若 DOM 提供下标，先拒绝空串、非十进制整数和越界值。
2. **扑救**　[原比赛引擎](../src/game/match/engine.ts)和 [PES 结算](../src/game/pes/settle.ts)写入的 `save.team` 为防守方，`playerId` 指门将。现有合成器的额外镜头将 `entry.team` 当进攻方，并从句首取射手。像素适配时单独取这条事件的副本，翻转为进攻方，移除作为射手提示的门将 ID，以中性「进攻球员」代替句首姓名。以原事件的防守方和 ID 绑定门将。无法核实的射手不显示姓名或号码，字幕只写「扑救」及可靠的门将信息，不断言抱住或脱手。
3. **中框**　只取明确命中门柱或横梁的 `miss`，排除「偏出门柱」「高出横梁」等方向描述和语义不明的记录。普通绝佳机会未进不能改成神扑。有明确命中部位时让剧本目标匹配该部位，否则跳过不一致的镜头。
4. **非进球的生成**　每条合格事件单独传 `{ ...record, goalDetails: [], keyEvents: [eventCopy] }` 给构建器，使用含原 `seq` 的独立临时 ID。仅接收与来源时刻、种类和双方一致的结果。键为 `record.id + '/e/' + seq`。有进球时最多补 2 条，无进球最多 4 条，按事件顺序选。屏蔽合成器在空战报上生成的保底演示，进球构建时附带的额外镜头也不重复放入。
5. **顺序与身份**　以逻辑秒、可用的日志顺序、稳定原下标排序，同一秒多球不能按分钟去重。射手与助攻者先用本场 `GoalDetail`，再用同侧 `playerStats` 的 `playerId/sourceId`，再取可确认的身份提示。剥离主客前缀之前先核对队别。同名不跨队猜，背号 0 合法，缺号隐藏。外观可用 `resolve3DAppearance` 或确定性默认值。避免从现在的阵容覆盖历史姓名、号码和身高。推定的防守配角不作实名战报信息。
6. **明确排除**　`shootoutKick`、点球大战比分和两回合总比分不参与本场片段。常规时间及加时的 `penalty` 进球可播。无射手详情的进球可参与记分，不能为它生成一位射手。

### 4.3 比分与结果

- 在每个片段生成前建立独立的计分时间线。先取 `keyEvents` 中带明确得分方的正式 `goal`，按日志顺序逐球累加，主客分别核对 `record.score`。若完整，用 `entry.goal` 的队别、射手 ID、十分之一秒时钟与同刻次序绑定详情。无详情的进球也累加，例如乌龙球。
- 日志不完整时，仅当全体有效 `goalDetails` 按队统计与本场比分相符，才按时间与原下标重建。证据有冲突、同刻先后无法区分或片段无法唯一绑定时，隐藏受影响镜头的动态比分，保留队名、时刻和事件。绝不展示未经核验的 0:0 或把终场比分套到每一球。
- 非进球镜头前后分数相同。进球在 `tSec >= resultSec` 才由 `before` 切到 `after`。倒拖自动还原，丢帧跨过结果点也只显示一个正确状态。只有 `outcome === 'goal'` 允许进球横幅、撞网及庆祝。扑救显示「扑救」，门框显示「中框」。不以网格接触、球的像素位置、`bannerActive` 单独判定进球。
- 例如，主队先因对方乌龙得分，随后客队有一粒正常进球。若完整日志含两球而 `goalDetails` 只有客队一球，点第 0 项应看到 1:0 → 1:1。日志也缺了乌龙时隐藏动态比分。

### 4.4 三种时间各司其职

| 时间 | 用途 | 实现 |
|---|---|---|
| 比赛逻辑秒 `clock` | 关联事件及展示比赛时刻 | 用 [`displayClock`](../src/game/match/time.ts) 和 [`clockText`](../src/ui/format.ts)，时长优先取战报。旧档缺时长时统一与同页进球表对齐，当前该表兜底为 600，正常新记录按实际值常为 900。不要直接用封顶 90′ 的剧本 `minuteLabel` 展示加时 |
| 本镜秒 `tSec` | 采样、拖动、跳转、导出 | 纯剧本的触球点为 `leadInSec`，结果点为 `leadInSec + flightSec`，终点为 `totalSec`。三者只在建片段时计算一次 |
| 现实毫秒 `now` | 播放器调度 | rAF 时间差除以 1000，乘速度，裁到片段范围。暂停、拖动、换镜、恢复标签页时重置计时基点，后台不补帧 |

用相同的 `tSec` 生成动作、球、相机、拖尾和结果。采样前拒绝非有限时间并将有效值限制在片段内。精确跳到结果点时，浮点运算 `(leadInSec + flightSec) - leadInSec` 可能略小于 `flightSec`。记分与横幅用已保存的绝对结果点比较，几何采样照常，球网从实际撞网时刻才起波。

顿帧只影响预览的播放调度。建议触球 33 ms、进球 66 ms，跨过标记时锁到标记并记为本次已触发。暂停、逐帧、拖动与导出不插入隐形帧，重播重置标记。切镜和切主题不能推进比赛或重复触发。

<a id="visual"></a>

## 5. 画面与动画实现

### 5.1 首个样片的分镜

用附录的首球定样。默认 `phosphor_green`，逻辑画布 240×135，主队实心亮衣、客队暗衣竖纹，门将手套有两个独立的高光色块。换成客队进攻也不交换主客纹样。球场线和草纹保持暗色，球用最亮色加暗边，人物下方有随腾空缩小的地影。

| 本镜时刻，约值 | 球与人 | 镜头和检查点 |
|---|---|---|
| 0.00 s | 助攻者、射手和防守方入画 | 斜角交代传球方向，看到球和接球队员 |
| 0.95 s | 射手结束冲刺，右脚准备支撑，左腿后摆 | 视觉重心转到射手。侧面看清摆臂与两腿间隙 |
| 1.22 s | 左脚触球，跟随动作开始 | 足球和鞋尖接触，比分仍为 0:0。切机位后仍在这一瞬间 |
| 1.48 s | 球离脚，门将启动 | 跟向门框，拖尾指向来路，不从球前方穿过 |
| 1.736… s | 进球结果生效 | 0:0 → 1:0，门线和撞网是两个时刻 |
| 约 1.84 s 起 | 射手庆祝，门将落地，球网回弹 | 先读清落点再给庆祝，不能让球跳回中圈 |
| 3.836… s | 本镜结束 | 单镜停住，连播继续下一条。不得提前加载后续比分到记分条 |

另做四张并排的评审定格图，分别为蓄力、脚或额头触球、门将最大伸展、球网最大形变。每次改投影或描边都与上次定格对照，先确认动作轮廓，再调滤镜。

### 5.2 世界坐标与机位

球门线地面中心为原点，面向球门向右为 +X，向上为 +Y，向中场为 +Z，长度单位米。剧本直接使用 `spot`、`target` 与帧的 `ball`。不要对战报的 100×64 坐标重复做 PES 变换。标准门柱在 X = ±3.66，横梁 Y = 2.44，球半径 0.11，点球点 Z = 11。

对任意世界点 P，取相机位置 C、目标 T、垂直视场角 v、画布宽高 W、H。以下向量均在世界空间，角度传给三角函数前转弧度。

```text
F = normalize(T - C)
R = normalize(cross(F, [0, 1, 0]))
U = cross(R, F)
D = dot(P - C, F)
f = H / (2 * tan(v / 2))
sx = W / 2 + f * dot(P - C, R) / D
sy = H / 2 - f * dot(P - C, U) / D
```

先裁到近裁面 `D >= 0.15`，再投影。跨近裁面的线段先裁断，离屏包围盒与画布求交。相机过于接近竖直时改用备用上方向量。关节和相机保持浮点，进入光栅器再对像素坐标取整。

| 机位 | 初始构图建议 | 运动与用途 |
|---|---|---|
| `broadcast` 斜角转播 | 相对射门点偏侧约 8 m，高 5 m，向中场退 10 m，垂直视场角 36° | 默认。前奏容纳传球方和射手，触球后跟球转向门框 |
| `goal_angle` 门侧低角度 | 在门柱外侧约 3 m，高 1.9 m，Z 约 1 m，视场角 44° | 从侧面看人墙、头球和手套。镜头与球路同侧被遮时切对侧 |
| `side_scroll` 横向跟拍 | 相对焦点横移约 12 m，高 2.6 m，视场角 34° | 追随球的纵深移动，突出支撑腿、摆腿和腾空高度 |

机位值是起点。先预采样传球、触球、结果三处关键构图，边缘预留画面短边的 6%。触球优先保足球与完整射手，结果优先保足球、门将和落点。构图放不下时先后退，再切广角，宁可缩小远处配角。用片段局部时间的 `smoothstep` 连接预设焦点和距离，避免依赖上一帧的滤波状态。极端输入回到安全斜角。首版禁用自由旋转，M4 再开放。

### 5.3 骨架、接触和动作

**13 个主关节**为头中心及成对的肩、肘、腕、髋、膝、踝。颈根、骨盆中心、鞋尖和手套为派生点。以身高 H 米为基准，直立时踝、膝、髋、肩、头中心高度先取 H 的 4%、28%、53%、84%、93.3%，头径约 13.4% H。1.78 m 参考人的肩宽 0.42 m、髋宽 0.26 m，按体型和身高缩放。近景主角站高目标 28–44 逻辑像素，远景小人简化发型和纹样。使用真实身高差，不强行把每个人拉成相同屏幕高度。

- 以髋为根，按躯干、肩髋、四肢顺序做前向运动学。剧本 `yaw=0` 朝球门，前向为 `(-sin(yaw), 0, -cos(yaw))`。保留 `visible`、`mode`、`lift`。跑动 `phase` 可以大于 1，庆祝使用已过秒数，不能统一截成 0–1。
- 脚底接地先解最低支撑点，再施加一次 `lift`。左脚射门镜像动作侧与平衡臂，校准根相对球的侧偏，保持场地、球路与进攻方向不变。头球用颈与躯干前压，避免照搬落地后的踢球动作。
- 触球前后约 80 ms 用局部权重对齐脚背或额头与球表面。支撑脚锁定，踝、膝或颈在自然活动范围内修正，不能靠拉长小腿或改变球路补误差。身高差过大时先调整预备步或跳高，再复查投影接触。
- 门将从 `keeperPose.body/left/right/landed` 取躯干中心、手套位置和落地比例。手套在 `GLOVE_Z` 平面，由肩到腕做两段反向运动学，肘向外下方弯曲，可达距离限制在两段臂长之和。倒地时躯干滚转、髋腿滞后，落地后不沉入草地。

| 场景 | 动作衔接 | 容易穿帮的地方 |
|---|---|---|
| `goal` 单刀或配合 | 带球或 `pass` → `sprint` → `kick_windup` → `kick_follow` → `celebrate` | 无助攻不画凭空传球者，左右脚要能从侧面辨认 |
| `header_goal` | 传中 → 蹬地 → `header_jump` → 落地减速 | 最高点额头接球，守方争顶不应盖住球，落地不再补一脚 |
| `freekick_goal` | 助跑、抽射、人墙 `wall` 起跳、球越墙 | 按帧中可见防守者画人墙，起跳不穿地 |
| `penalty_goal` | 定点、短助跑、门将选边、破门 | 不画人墙、争顶或不存在的助攻，扑错方向也能读清结果 |
| `save` | 门将封堵后抱球或挡出 | `catch` 贴手套，`parry` 球弹回场内，不庆祝、不改分 |
| `woodwork` | 击框、回弹、回落 | 反弹点贴门框，网不动，无进球横幅 |

### 5.4 整数像素渲染

1. 为逻辑画布分配 `Uint8Array(W*H)` 和复用的 RGBA `ImageData`。每个主题有底、场线、暗面、主色、高光五个索引，参数见[视觉设计第 5 节](s6-pixel-goal-replay-design.md)。透明遮罩用独立哨兵值 255，不能让黑色描边变成透明。
2. 先画草地、禁区线、球网远面和地影。按相机深度从远到近提交人物、球、门框和前网，等深用稳定角色键打破平局。相交严重时将门框拆段按深度裁切，保持球入网前后遮挡正确。
3. 单人内部用远侧肢体、梯形上身、头发与面部朝向、近侧肢体分层。线段用整数步进，四肢用变半径胶囊，端点重合退化为圆。按投影包围盒加 1 px 余量借用局部遮罩，避免固定 48×48 截掉飞扑的双臂。由原始遮罩做四邻域外扩，单独合成 1 px 暗轮廓，不能边扫描边扩散。
4. 球衣从公开外观提取实心、条纹、斜带等轮廓。纹样锚在躯干的局部坐标，低分辨率时优先保主客明暗差和手套。号码放 HUD，躯干空间足够才绘背号。球用至少 1 px 半径，尾迹按固定时间间隔采样，切镜清空。
5. 碰网时间为 `sinceImpact - netHit.delay`，非负才对网格调用 `ripple(distance, time, speed)`，沿 `netHit.normal` 位移并固定网框。无 `netHit` 不变形。只使用剧本采样的球坐标，不能对球再施加一次碰撞。
6. 最后查色表并一次 `putImageData`。关闭平滑，CSS 使用 `image-rendering: pixelated`，不按设备像素比放大逻辑缓冲。取可用宽高能容纳的最大整数倍，余量留边。小于 1× 时优先降低逻辑档位，仍放不下才按比例适配。扫描线和暗角使用独立 CSS 层，首版不做全屏反色闪白。

<a id="trace"></a>

## 6. M3 轨迹前奏与直播小窗

### 6.1 先解决进球后回中圈

[物理引擎的 `checkRules`](../src/game/pes/sim.ts) 发出进球事件后立即执行 `setupKickoff`。轨迹每 6 个物理步记录一次，首个含进球的检查点可能已经采到重新开球，甚至已经回到 `play`。附录中，帧 2208 的球距门线 1 m，帧 2209 的球已在中圈附近。也存在战报目标区域与 2D 射门轨迹不重合的情况。

**采用一次明确的切镜**。轨迹只表现最后一次连续进攻到射门前的走位，射门蓄力、触球、飞行、门将和入网全由同一段战报特写完成。避免把前一帧的球硬拉向另一条球路。前奏用广角，进入特写时切到所选机位并清空残影，进度条标注分界。保留「只看战报重演」选项。

### 6.2 赛后片段获取

1. 先准备全剧本，首帧不等网络。对本人已公布、同季且允许重看的联机记录，M3a 在 [`ensureReplay2D`](../src/ui/replay-2d.ts) 的加载成功分支保留可选 `liveTraceRev` 与记录 ID，重置时一并清除。没有版本提示、只有本地开球快照或跨季已过期时，直接用剧本。不能为像素重演另起整场模拟。
2. 玩家选择轨迹时，以同一 ID 调 [`fetchLiveTraceMeta(id, true)`](../src/online.ts)。授权及完整性以服务器响应为准。要求版本支持、`complete`、终场检查点、非 `recomputing`，并检查终场本场比分与记录一致。元数据中按 `seq` 与球队、射手、逻辑秒核实目标进球。缺 `seq` 时其余字段必须能唯一匹配。
3. 找到该日志在 `meta.log` 的下标 i，取首个 `logCount > i` 的检查点，核对前后比分变化。按该帧向前最多取 `ceil(8 * meta.hz)` 个采样间隔。用 `meta.chunks` 的实际帧范围选交集，以 `fetchLiveTraceChunk(id, index, meta.rev)` 取块，`decodeTraceChunk(bytes, meta.posScale)` 解码。只取当前片段需要的块，拒绝错版、短块、非有限坐标和不支持的格式。
4. `status: 'stale'`、版本变化时丢掉旧块和旧请求结果，重取元数据最多一次。403、404、超时、解码失败、检查点不齐均回退剧本。片段已播则在下次重播启用走位，不能中途改时间轴。缓存只活在当前会话，按比赛、版本、块号隔离，建议最多保留 3 个完整解码块。
5. 同一播放实例选定来源后锁定至本次结束。请求尚未完成时切球、退出或换账号，不允许把晚到的块合入新片段。

### 6.3 从轨迹提取动作

| 数据 | 取法与保护 |
|---|---|
| 时间轴 | `TraceHeader.hz` 当前为 10，按物理采样间隔组织前奏。用 `traceFrameTime` 和事件逻辑秒定位，时间相同时比较帧序。死球可能停钟，不能用 `clock * 10` 直接推帧号 |
| 射门 | 在已公开的连续进攻段内，从进球检查点往前找最近的 `fx.kind === 'shot'`。用进球详情的 `playerId` 匹配同队 `roster.ref`，再用当帧在场 `pid`、出脚前的持球或球员与触球点接近交叉验证。头球可无持球帧。冲突或无法定位时舍弃前奏 |
| 名单 | `sampleInterpolatedFrame` 输入当前块、元数据、按 pid 建立的名单和帧游标。按 `pid` 保持身份，先检查相邻帧的 `findLineupSlotsForFrame`。槽位换人、空槽、红牌后禁止把旧人插值成新人 |
| 连续性 | 向前取至多 5 秒的可用前奏，遇换边、重新开球、换半场、射门后重置或缺块就截断。相邻球位跳变 ≥18 m、人物跳变 ≥12 m 时沿用轨迹层的断开规则。前奏不足 0.6 秒则放弃 |
| 动作 | 取射手、明确助攻者、防守门将及关键时刻邻近的至多 6 人，按 ID 稳定选角。对连续的同一 pid 用相邻位置差算速度，预存累计行程作为跑动相位。整数帧返回的人物 `vx/vy` 可能为零。速度进入跑动建议 1.2 m/s，退出 0.9 m/s。无可靠归属的特效不派给最近的人 |
| 攻向 | `s = (flip ? -1 : 1) * (side === 'home' ? 1 : -1)`。使用射门前的 `flip`，不重复套用 2D 屏幕翻转。位置转为 `(s*y, z, pitch.HL - s*x)`，球员地面高度为 0，朝向向量转为 `(s*fy, 0, -s*fx)`。地线用 `pitch.HL/PEN_D/PEN_W/GOAL_HALF` 等原始尺寸 |

举例，主队上半场向 +x 进攻，球在 `(41.5, 2, 0.4)`，换边后变为 `(-41.5, -2, 0.4)`，两者都投到门前 `(2, 0.4, 11)`。客队反向同测。不要把已经过屏幕旋转的坐标再换一次边。

**时间拼接**　先确定剧本切点 B，脚射取 `0.78 * leadInSec`，头球取 `0.62 * leadInSec`。令 `warmup = leadInSec - B`。轨迹切点取射门特效时刻往前约 `warmup` 对应的帧，保留切点前连续段并将首帧时间归零。其时长记 A。前奏只插值到切点，`t >= A` 时采样剧本 `B + (t - A)`。本镜触球、结果、结束分别为原剧本对应时刻加 `A - B`。没有前奏时 A、B 均为 0。点球和任意球若仅有静止准备画面，直接保留全剧本。

### 6.4 直播只响应画面已播到的进球

- **触发**　仅在玩家开启「进球像素小窗」后启用，优先本人比赛。联机轨迹分支在 `noteTraceEvents` 已消费的新日志处观察 `type === 'goal' && entry.goal`，再核对当帧检查点的比分。取 `min(floor(cursorFrame), allowedFrame)` 为上限，日志只读至该帧的 `logCount`，采样的下一帧也受此上限约束。[服务端](../server/app.ts)允许预取，下载成功或 `allowedFrame` 前移都不代表观众已看到该进球。
- **来源**　联机只读已提交的当前版本块，不取 `pendingMeta`，不主动请求全量。友谊赛仅在本地正常推进时观察 `noteEvents`。若需走位，在既有物理步完成后按每 6 步采一次，最多 81 个样本，复制必要数值，不保存引擎对象。未开启时不采样。无可靠联机来源、重算中或断线追帧时跳过小窗。公开观战另行启用时只读 `spectatePlaybackSnapshot()` 同一播放窗口，绝不取本人比赛上下文。
- **建片**　直播没有完整 `MatchRecord`。在纯逻辑层为已有单球构建器增加窄入口，输入已公开的 `entry.goal`、两队公开名称与球衣、镜头前后比分和事件键。复用同一套剧本构造，不伪造完整战报。只用已发生的前奏与合成收尾，不等待未来两秒。缺可靠进球详情则保留原横幅。
- **去重**　以比赛身份、日志序号、得分方和进球后即时比分作为已播键，版本号独立用于失效控制。初次进入、重连、游标后退、喊话重算时先建立当前日志基线，取消旧版本待播项，不补弹历史进球。新版本重复同一球不再弹。切比赛或退出时释放缓存。
- **呈现**　与主球场分开的非模态小窗，标注「重演」，不抢焦点、声音或指针，只有关闭和「本场不再显示」可点击。最多 3.5 现实秒，优先保留触球前 0.6 秒、完整飞行和结果后约 1 秒。空间不足、战术面板打开或已有其他弹窗时只显示可跳过的文字提示。新球到来只保留最新一个。比赛结束、页面隐藏或教练操作优先，直接收起，不延迟完赛。
- **隔离**　小窗不调用暂停、变速、比赛保存、`advanceTo`、`hooks.finished` 或 `hooks.refresh`。渲染失败仅关小窗，不得使主场下一帧停止调度。

<a id="studio"></a>

## 7. 生成器、导出与聊天

### 7.1 首版工作台和独立创作

| 能力 | M2 战报内工作台 | M4 独立生成器 |
|---|---|---|
| 内容 | 当前镜头、全场高光 | 从当前画面复制为草稿，或从俱乐部外观页新建 |
| 动作 | 只读本球动作 | 跑动、蓄力抽射、头球、飞扑、庆祝。循环预览单动作，可切左右脚 |
| 分辨率 | 160×90、240×135 默认、320×180 | 同左，导出前显示实际输出尺寸 |
| 色板 | `phosphor_green` 默认、`gb_pocket`、`fc_pitch`、`amber_crt` | 同左，可微调亮度。保持五阶对比与主客纹样 |
| 镜头 | 三预设、重置 | 增加水平环绕、键盘微调、复位，限制镜头穿地 |
| 人物 | 本场射手、门将等只读角色 | 选择本人一线队、名人堂或匿名人偶，编辑的是预览副本 |
| 保存 | 页面会话内记住视觉选项，刷新回默认 | 本地文件下载，自由创作不写入比赛档案或名人堂 |

默认打开描边、轻扫描线和短尾迹。震动和顿帧默认关闭，可在工作台开启。点「重置画面」只重置样式和机位。恢复球员、动作等内容需另点「重建草稿」。自由创作不展示正式比分、赛季荣誉或「本场进球」标志。

从 [`game.roster` 和 `game.hallOfFame.entries`](../src/game/types.ts) 只复制预览必需字段。现役号码读 `number`，名人堂读 `shirtNumber`。名人堂条目没有完整身高和外观快照，同 ID 仍在队时可以使用当前外观并标注，其他情况显示「示意造型」。不解封号码，不修改已装备球衣。球衣只读 [`publicClubCosmetics`](../src/game/club-cosmetics.ts) 过滤后的公开字段，历史战报没有快照时使用默认主客纹样。

### 7.2 本地导出顺序

1. **静态 PNG**　优先实现。导出当前逻辑帧，可选原尺寸或 2×、4× 整数放大。默认纯画面。海报模式另绘标题、来源、时刻和已核实的比分，预览与导出使用同一排版。CSS 扫描线、操作按钮和页面内容不截入文件。
2. **PNG 图集**　默认 12 fps，按行从左到右排布，随图给出帧宽高、列数、帧数、帧间隔和循环信息。首轮上限 96 帧、每边 4096 px、总面积 8 百万像素，超出时提示缩短片段或降低档位，不静默裁掉进球。
3. **GIF**　等图集通过内存验收后再做。复用索引色表，默认 10 fps，单镜最多 6 秒，逐帧编码，避免缓存整段 RGBA。动态导入编码器，优先 Worker，支持取消和进度指示。失败可退回 PNG。
4. **采样约定**　导出开始时冻结配置与选区 `[start, end]`，按 `start + i/fps` 取样到结束前，再补一个准确末帧，帧数上限含末帧。导出不依赖当前屏幕刷新率或预览速度。文件名使用安全的本地序号，完成或取消后回收 URL、临时画布和 Worker。

### 7.3 聊天重演

- 全场卡 `share.kind === 'match'` 使用 `buildHighlight3DClipsFromSharedMatch`，只播卡内 `goals`。现有分享最多取前 12 球，列表为空不展示伪造兜底，数量或队别与终场不符时注明「部分进球」，隐藏不可靠的过程比分。
- 单球卡 `share.kind === 'goal'` 用 `buildHighlight3DClipFromSharedGoal`，单片列表下标为 0，原 `goalIndex` 可能为 3。保留分享卡的时刻和快照，校验比分前后只增加进球方一球。旧卡缺落点时标注示意。有不一致则隐藏相应信息，不访问分享者的完整战报来补齐。
- 保留原 3D 操作，在聊天卡旁增加独立的「像素」按钮，避免嵌套按钮。只在点击后实例化播放器。战报、聊天的生成种子可能不同，要求球员身份和结果一致，不要求跨来源像素逐点一致。
- 分享仍经现有战报或单球分享入口，由玩家明确发起。接收端在本地生成画面，个人主题和自由创作草稿不随消息传播。展示文本用 `textContent` 或 `esc`，颜色经 `sanitizeChatColor`，不向卡片写入原始帧、战术、隐藏属性、会话信息或自定义 HTML。

<a id="release"></a>

## 8. 性能、降级与发布

### 8.1 测量方法和首轮目标

以下均为待原型验证的预算。以 240×135、最多 7 个剧本角色、默认主题和三种机位轮播为基线。另测 320×180、拥挤人墙和 2D 同屏。记录设备型号、系统、浏览器、版本、分辨率与节能状态。

| 项目 | 建议目标 | 验证方式 |
|---|---|---|
| 载入隔离 | 未打开时不新增像素资源请求。只打开像素播放器不触发 Three.js 或 `.glb` 下载 | 生产构建后用新会话对照 Network 与构建产物，统计新增懒加载 JS/CSS 压缩体积，首轮目标 ≤ 60 KiB |
| 首帧 | 已有完整战报、模块缓存命中时，从点击到首帧提交 p95 ≤ 200 ms | 重复 30 次。冷加载另列网络、补档、解析、首绘时间，不用热启动数据代表冷启动 |
| 动画 | 桌面目标 60 fps、手机保底目标 30 fps。帧处理 p95 分别 ≤ 8 ms、≤ 16 ms | 预热 5 秒，连续测 60 秒。统计采样、骨架、投影、光栅、提交总耗时和 rAF 实际帧间隔，分别报告 p50、p95、超过 50 ms 的帧数 |
| 缓冲 | 索引和 RGBA 每像素共 5 字节，240×135 为 162,000 B，320×180 为 288,000 B | 这里只算两块基础数组。另计遮罩、深度、浏览器副本、轨迹、图集与编码的峰值 |
| 释放 | 反复开关 30 次后残留像素弹窗、活跃像素 rAF、观察器和 Worker 均为 0 | 同一剧本循环切换画质和页面，检查分配记录、可达对象、脱离 DOM 的画布与释放后内存趋势 |
| 直播 | 不丢主画面事件，不改变比赛进度，教练按钮可操作 | 对比同一轨迹开启与关闭小窗，核对游标、日志序号、比分、完赛回调和帧时间分布 |

降级顺序建议为关闭次要特效和尾迹 → 限制像素渲染为 30 fps → 降至 160×90 → 小窗改文字、手动播放器保留静帧与逐帧。连续两个 2 秒窗口超预算才降一级，单镜内不反复升降。始终按时间采样，降帧不延长比赛或改变结果。导出按用户选定尺寸独立处理。

### 8.2 分期开关与回退

建议在前端配置集中定义 `pixelReplay`、`pixelTrace`、`pixelLive`、`pixelStudio`、`pixelChat`，默认关闭。后四个开关均依赖总开关。内嵌工作台随 M2 开放，独立创作和文件导出才依赖 `pixelStudio`。开关不写入游戏存档，不影响服务器访问权限。

- 先用开发样片验动作，再用 S6 测试存档分别验证离线与联机复盘。M2 稳定后再开轨迹，直播最后单独试放。关闭轨迹时直播仍可使用已确认进球的剧本。
- 轨迹串场、比分不一致或提前揭晓时立即停用对应入口，清空会话与旧请求，保留纯战报重演。若剧本也错球或影响主比赛则关闭总开关。静态构建开关若需重发前端，按版本回退流程发布，不假设有远程热开关。
- 开发调试面板可显示来源、机位、当前帧、采样毫秒与回退原因，例如 `no_trace`、`rev_changed`、`ambiguous_event`、`canvas_unavailable`。不增加线上上报，不记录用户名、战报正文或原始帧。正式发布前不改玩家更新说明。

<a id="acceptance"></a>

## 9. 开发拆分与验收

### 9.1 按依赖顺序提交

下列文件名为建议新增项。每个提交连同对应测试一起验收，先让一粒左脚球从数据到屏幕跑通，再扩到六类场景。

| 任务 | 依赖 | 代码落点 | 可独立验收的结果 |
|---|---|---|---|
| 01 片段和计分 | 无 | `src/game/pixel/{types,adapter,timeline}.ts` | 附录样例正确定位第 2 球，直接跳结果和倒拖一致，无 DOM 和 Three.js |
| 02 骨架与投影 | 01 | `src/game/pixel/{skeleton,camera}.ts` | 给定秒数可返回有限的关节点、地影、球和深度，左右脚、冲顶、手套可测 |
| 03 软件光栅 | 02 | `src/ui/pixel/{palettes,rasterizer}.ts` | 无浏览器也能生成确定性的索引帧，检查四张定格图，完成 M1 |
| 04 播放与工作台 | 03 | `src/ui/pixel/{renderer,player-modal,controls}.ts`、`pixel.css` | 单实例弹窗、进度条、调速、三档画质、四套色板、三机位和减少动态效果 |
| 05 接入复盘 | 04 | `src/ui/{screens/review,app}.ts`、`src/ui/pixel/features.ts` | 赛季门槛、逐球、连播、补档、错误与资源释放通过，完成 M2 |
| 06 赛后轨迹 | 05 | `src/game/pixel/trace-adapter.ts`、`src/ui/pixel/trace-source.ts`、`src/ui/replay-2d.ts` | 按需取块、单次切镜、无轨迹回退，完成 M3a |
| 07 直播小窗 | 06 | `src/ui/pes-pitch.ts`、`src/ui/pixel/live.ts`、`src/game/highlight-3d.ts` 的纯函数入口 | 已播事件触发，断线、换版、重绘和强制离场无残留，完成 M3b |
| 08 创作与社交 | 05 | `src/ui/pixel/{studio,export,chat}.ts`、`src/ui/screens/{club,chat}.ts` | 独立草稿、PNG、图集、GIF、聊天播放分别提交和开关，M4 不阻塞首版 |

### 9.2 拟新增自动化用例

| 测试文件（均放 `tests/`） | 输入与必验断言 |
|---|---|
| `pixel-adapter.test.ts` | 复用[现有高光样例](../tests/highlight-3d.test.ts)的数据形状。覆盖六种 `kind`、四种 `outcome`、同秒多球、0 号、同名异队、换人、无助攻、0:0 空报与有扑救、乌龙、加时、总比分和点球大战。输入冻结后仍可构建 |
| `pixel-timeline.test.ts` | 采样首帧、触球、结果前 1 ms、结果点、结果后 1 ms 和末帧。顺播、倒拖、变速、掉帧、重播后同刻分数与姿态相同。非进球永不触发庆祝 |
| `pixel-pose-camera.test.ts` | 160、178、206 cm，左右脚镜像、头球、人墙、横扑，球朝两侧门柱。三机位下关键点有限，近裁面不爆点。建议触球最近轮廓间隙在默认画质 ≤ 1 px，支撑脚接地时不悬浮 |
| `pixel-raster.test.ts` | 3 档分辨率 × 4 色板 × 3 机位。索引不越界、球可见、无透明洞、描边不扩散、近景不截肢。在固定 Node 环境比较少量基准帧校验值，浏览器另看构图，不比较 CSS 和系统字体字节 |
| `pixel-player-ui.test.ts` | S5 隐藏、S6 看旧档、联赛/杯赛/挑战/远征、详情慢响应、切账号、双击、坏索引、Canvas 为空、键盘、减少动态和重复开关。用假 rAF 确认暂停与关闭后无挂起任务 |
| `pixel-trace.test.ts` | 主客队两种攻向、停钟重复秒、跨块、换人同槽、红牌、无射门者 ID 的特效、进球立即开球、错版和块缺失。断言轨迹模式不会把球插回中圈 |
| `pixel-live.test.ts` | 预取区有进球但游标未到时弹出 0 次，播到后 1 次，重连或换版不重复。比较开关前后的相同种子和指令，比分、日志、随机状态、结算回调次数一致 |
| `pixel-studio.test.ts` | 自由创作不写档，0 号与名人堂缺身高，截断的分享卡、异常颜色、旧卡、取消导出、图集越界和资源回收 |

### 9.3 首版放行清单

- [ ] 固定样片在桌面、360 px 竖屏和手机横屏各过一次。无滤镜、无文字提示时，评审者能分辨进攻方、射门脚、头球与门将触球，能区分入网、扑出和中框。
- [ ] 在网络面板阻止模型加载后，像素动画仍独立播放。无 2D 快照的旧报可播。详情失败、退后台与关窗不出现白屏、抢焦点或丢失原播放器进度。
- [ ] 按第 8 节附设备、实测表、四张关键帧及异常回退截图。关闭总开关再测旧流程。比对只读前后战报、存档和赛果，排除正常的联机详情缓存补齐。
- [ ] 新增像素测试、既有回归和资源受限构建通过。M3、M4 未验收时保持相应开关关闭，不能以 M2 测试代替直播与分享验收。

### 9.4 仓库验证命令

遵守 [AGENTS.md](../AGENTS.md) 的进程树总预算。以下适用于有效逻辑 CPU 至少 2 个且可绑定 CPU 0 的 Linux 环境，命令串行执行。其他环境先选可用单核或等效限额，单逻辑 CPU 环境必须限制为 0.5 CPU。联机测试需要本机回环端口。

```bash
nproc
taskset -pc $$
cat /sys/fs/cgroup/cpu.max
export RAYON_NUM_THREADS=1 GOMAXPROCS=1
taskset -c 0 npm test -- --maxWorkers=1 --no-file-parallelism \
  tests/highlight-3d.test.ts tests/review-highlights-diagnosis.test.ts \
  tests/review-cups-ui.test.ts tests/pes-pitch.test.ts \
  tests/spectate-trace-ui.test.ts tests/chat.test.ts
taskset -c 0 npm test -- --maxWorkers=1 --no-file-parallelism tests/live-trace-stream.test.ts
```

2026-12-14 文档核查时，以上两组现有测试分别通过 48 项和 3 项。像素代码落地后再执行以下命令。`smoke:animation` 现有覆盖面是比赛动画，需在[浏览器脚本](../scripts/match-animation-smoke.mjs)增加像素入口、选球、切机位、截图与退出步骤后才能作为像素验收依据。

```bash
taskset -c 0 npm test -- --maxWorkers=1 --no-file-parallelism tests/pixel-*.test.ts
taskset -c 0 npm run smoke:animation
npm run build:safe
```

<a id="fixture"></a>

## 附录 A. 用现有代码复现一粒球

在仓库根目录、依赖已安装的情况下运行。资源条件同第 9.4 节。本例新建临时游戏，在内存中执行一次录制，供开发和测试取样。像素播放路径不能执行此脚本。

```bash
taskset -c 0 node --import tsx --input-type=module <<'NODE'
import { createInitialGame } from './src/game/state.ts'
import { teamInputFromAI, createMatchRecord } from './src/game/match/setup.ts'
import { PesEngine } from './src/game/pes/engine.ts'
import { recordPesTrace, decodeTraceChunk, sampleInterpolatedFrame } from './src/game/pes/trace.ts'
import { buildHighlight3DClipsFromRecord, sampleHighlight3DFrame } from './src/game/highlight-3d.ts'

const game = createInitialGame(77)
const [a, b] = game.aiTeams
const seed = 987654
const engine = new PesEngine({
  seed, home: teamInputFromAI(a), away: teamInputFromAI(b),
  durationSeconds: 900, knockout: false,
})
const { header: h, rawChunks, state } = recordPesTrace(engine, 'docs')
const record = createMatchRecord(game, structuredClone(state), {
  seed, isLeague: true, homeAway: 'home', opponentId: b.id, opponentName: b.name,
})
const clips = buildHighlight3DClipsFromRecord(record, { home: '#4f9dff', away: '#ff5a5f' })
console.log(record.score, h.frameCount)
console.table(clips.map(c => ({
  index: c.index, goalIndex: c.goalIndex, kind: c.kind, clock: c.clock,
  contact: c.leadInSec, result: c.leadInSec + c.flightSec, end: c.totalSec,
})))
const c = clips.find(c => c.goalIndex === 0)
if (!c) throw new Error('样例中没有进球，请检查数据版本')
const result = c.leadInSec + c.flightSec
console.log(c.striker.name, c.bodyPart, c.target, sampleHighlight3DFrame(c, result).bannerActive)
const i = h.log.findIndex(e => e.type === 'goal')
const f = h.checkpoints.find(cp => cp.logCount > i).frame
const meta = { ...h, allowedFrame: h.frameCount - 1, allowedClock: h.durationSeconds,
  totalChunks: rawChunks.length, complete: true, recomputing: false }
const chunks = new Map(rawChunks.map((bytes, j) => [j, decodeTraceChunk(bytes, h.posScale)]))
const roster = new Map(h.roster.map(p => [p.pid, p]))
for (const frame of [f - 1, f]) {
  const s = sampleInterpolatedFrame(chunks, meta, roster, frame)
  console.log(frame, s.phase, s.ball.x.toFixed(2), s.ball.y.toFixed(2), s.ball.z.toFixed(2))
}
NODE
```

**本次核对结果**　常规比分 2:2，共 9,921 个采样帧。原始合成器产出 6 镜，进球对应的 `index` 为 0、2、3、5，`goalIndex` 为 0、1、2、3。点第二球不能播放下标 1 的扑救。第一球逻辑时钟 210.2 秒，特写触球 1.22 秒、结果约 1.736116 秒、结束约 3.836116 秒。精确结果点的原始 `bannerActive` 在本次样例为 `false`，应按第 4.4 节处理。

| 轨迹帧 | 阶段 | PES 球坐标（米） | 应如何解读 |
|---|---|---|---|
| 2208 | play | (51.50, 2.15, 1.25) | 球还在向门线飞行 |
| 2209 | play | (1.55, 0.70, 0.00) | 已记分并完成开球重置，阶段名没有暴露这次跳变 |

阵容生成、引擎规则或剧本哈希发生变化时，这份现场样例也可能变化。开发第 01 项时将最小战报和必要片段固定为测试夹具，避免每次像素单测都模拟整场。保留空报、同秒多球和乌龙球等人工边界样例。
