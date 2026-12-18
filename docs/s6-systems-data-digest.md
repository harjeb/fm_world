<!-- 由 scripts/s6-balance/matrices.ts + s6-systems.ts 的 JSON 产物整理；
     复现命令见文末。数字全部来自 seed=20261218 的实际运行，未跑到的格子写 UNSAMPLED。 -->

# §六/§七 数据摘要（由 scripts/s6-balance/out-systems/*.json 生成）

样本：matrices 每格 PES n=16（8 种子×主客）/ fast n=80（40×主客）；systems 每格同口径。

## §六 阵型/风格
### formationMatrix（90 有序格）
- pes: n=16，Holm 校正后显著 0 个有序格 / 90
- fast: n=80，Holm 校正后显著 12 个有序格 / 90
  - 4-1-2-1-2 vs 4-3-3: 胜率 21.2% CI[13.7%,31.4%] pAdj=1.99e-02 dev=-28.75pp
  - 4-3-3 vs 4-1-2-1-2: 胜率 56.2% CI[45.3%,66.6%] pAdj=1.99e-02 dev=6.25pp
  - 4-1-4-1 vs 3-4-3: 胜率 22.5% CI[14.7%,32.8%] pAdj=2.40e-03 dev=-27.5pp
  - 3-4-3 vs 4-1-4-1: 胜率 65.0% CI[54.1%,74.6%] pAdj=2.40e-03 dev=15pp
  - 5-3-2 vs 4-4-2: 胜率 16.2% CI[9.8%,25.8%] pAdj=1.98e-03 dev=-33.75pp
  - 4-4-2 vs 5-3-2: 胜率 55.0% CI[44.1%,65.4%] pAdj=1.98e-03 dev=5pp
  - 5-3-2 vs 3-4-3: 胜率 18.8% CI[11.7%,28.7%] pAdj=1.05e-03 dev=-31.25pp
  - 3-4-3 vs 5-3-2: 胜率 61.3% CI[50.3%,71.2%] pAdj=1.05e-03 dev=11.25pp
### styleMatrix（110 有序格）
- pes: n=16，Holm 校正后显著 0 个有序格 / 110
- fast: n=80，Holm 校正后显著 6 个有序格 / 110
  - parkBus vs fluidCounter: 胜率 25.0% CI[16.8%,35.5%] pAdj=4.85e-02 dev=-25pp
  - fluidCounter vs parkBus: 胜率 60.0% CI[49.0%,70.0%] pAdj=4.85e-02 dev=10pp
  - catenaccio vs fluidCounter: 胜率 21.2% CI[13.7%,31.4%] pAdj=5.48e-03 dev=-28.75pp
  - fluidCounter vs catenaccio: 胜率 61.3% CI[50.3%,71.2%] pAdj=5.48e-03 dev=11.25pp
  - tikiTaka vs fluidCounter: 胜率 20.0% CI[12.7%,30.0%] pAdj=2.80e-03 dev=-30pp
  - fluidCounter vs tikiTaka: 胜率 61.3% CI[50.3%,71.2%] pAdj=2.80e-03 dev=11.25pp

## §六 双引擎相对产出差（点数/场，fast − pes，同种子配对）
- {'within-noise': 44, 'fast-better': 1, 'pes-better': 1}；n=16/臂
  - axis:possession.tempo=fast: fast 1.375 vs pes 0.625，Δ 0.75 CI[0.125,1.4375]
  - axis:advanced.possession.receiving=space: fast 0.688 vs pes 1.5，Δ -0.812 CI[-1.625,-0.0609]

## §六 体能成本（相对空白战术基线，终场体力 pp）
- pes 最低 5: style:highPress -4.34pp；style:directCounter -3.84pp；style:fluidCounter -3.7pp；style:wingPlay -3.15pp；style:verticalTiki -3pp
- pes 最高 5: axis:transition.onLoss=regroup 1.36pp；style:catenaccio 1.64pp；style:parkBus 1.99pp；mentality:defend 2.23pp；formation:4-1-4-1 2.42pp
- fast 最低 5: mentality:attack -3.34pp；style:highPress -2.91pp；style:wingPlay -2.8pp；style:fluidCounter -2.28pp；style:directCounter -2.12pp
- fast 最高 5: formation:4-1-2-1-2 1.71pp；formation:5-3-2 2.39pp；style:parkBus 2.9pp；style:catenaccio 3.27pp；mentality:defend 5.16pp


## §六 交叉验证：worker-core mirror65 夹具 vs 本目录自建夹具（core-crosscheck.json）

同一组风格对、同一批种子方向；core 用 4 对（n=8/引擎），本目录为 matrices 的 n=16/80。

- blank-vs-control：
  - pes: core 胜率 25%（n=8，xG 1.471/1.462） vs 自建 胜率 31%（n=16，xG 1.423/1.067）
  - fast: core 胜率 50%（n=8，xG 3.21/3.203） vs 自建 胜率 39%（n=80，xG 2.155/1.981）
- highPress-vs-longBall：
  - pes: core 胜率 75%（n=8，xG 2.338/2.268） vs 自建 胜率 62%（n=16，xG 1.647/1.202）
  - fast: core 胜率 12%（n=8，xG 3.914/4.303） vs 自建 胜率 38%（n=80，xG 2.427/2.555）
- wingPlay-vs-directCounter：
  - pes: core 胜率 25%（n=8，xG 1.391/1.719） vs 自建 胜率 25%（n=16，xG 0.989/1.252）
  - fast: core 胜率 38%（n=8，xG 2.518/4.238） vs 自建 胜率 30%（n=80，xG 2.017/2.356）

结论：3 组对的胜负方向在两种夹具下一致（highPress vs longBall 在 PES 偏 highPress、在 fast 偏 longBall 的引擎内反转也复现），量级差异来自名单与样本量。


## §九 双引擎绝对水平偏差（正式偏差条目，不是备注）

基准：同名单、同熟练度、空白战术 4-3-3、标准环境；matrices/systems 的 `baseline-neutral` 格。
PES n=16 场 / fast n=80 场；区间为 95% bootstrap CI；配对差为同种子同主客方向的 16 对差值。

| 指标（每场） | PES | fast | fast − PES（配对） | §4.2 绝对目标 |
|---|---|---|---|---|
| 进球 | 2.375 [1.81, 2.94] | 4.45 [4.11, 4.79] | **+2.375 [1.50, 3.19]** | 2.8–3.6（两侧均越界：PES 低于下沿，fast 高于上沿） |
| xG | 2.10 [1.87, 2.37] | 4.11 [3.89, 4.34] | **+1.91 [1.39, 2.39]** | 无独立目标（随进球看） |
| 射门 | 20.1 [18.3, 22.0] | 25.1 [24.4, 25.7] | **+5.5 [3.0, 7.7]（+27%）** | 18–30（两侧都在带内） |
| 射正 | 9.38 [7.94, 11.06] | 12.68 [12.11, 13.24] | **+4.38 [2.50, 6.44]** | 8–14（两侧都在带内） |
| 传球成功率 | 72.7% [71.5, 74.0] | 80.8% [80.1, 81.4] | +8.1pp | 无固定目标 |

判定（阈值：进球 0.20/场、射门 15%，来自 stats.ts METRICS[].tolerance 的提议值，仓库无独立 §九 数值表）：
- Δ进球 +2.375 ≫ 0.20 → **P0 越界**；两侧 95% CI 不重叠（PES 上界 2.94 < fast 下界 4.11）。
- Δ射门 +27.3% > 15% → **P0 越界**。
- 同名单、同战术下 fast 的进球约为 PES 的 1.87 倍、xG 约 1.96 倍；这是本次测试最大的单项偏差，建议列入 §11 偏差排行榜第 1 位。
- 交叉印证：worker-core 的 mirror65 夹具（65 比赛评分镜像，stage 2，n=1000/引擎，见已提交的 `scripts/s6-balance/RESULTS.md`）同样复现方向（PES 3.60 球 [3.48,3.71] vs fast 6.65 球 [6.50,6.80]），量级不同来自名单属性，方向一致。

## §七 五大专项馆（xgΔ=主队进攻 xG 变化；xgAΔ=主队被射 xG 变化；ptsΔ=场均积分变化）
### complex pes
- complex:st:L5: n=16 胜率 37.5% xgΔ 0.018 [0.004,0.042] xgAΔ -0.024 [-0.073,0.000] ptsΔ 0.188
- complex:st:L10: n=16 胜率 37.5% xgΔ 0.033 [0.016,0.062] xgAΔ -0.024 [-0.073,0.000] ptsΔ 0.188
- complex:st:L15: n=16 胜率 37.5% xgΔ 0.041 [0.022,0.071] xgAΔ -0.024 [-0.073,0.000] ptsΔ 0.188
- complex:st:L20: n=16 胜率 37.5% xgΔ 0.046 [0.025,0.078] xgAΔ -0.024 [-0.073,0.000] ptsΔ 0.188
- complex:cb:L5: n=16 胜率 37.5% xgΔ 0.050 [0.000,0.149] xgAΔ 0.026 [-0.004,0.084] ptsΔ 0.188
- complex:cb:L10: n=16 胜率 31.2% xgΔ 0.059 [-0.041,0.187] xgAΔ 0.128 [-0.044,0.423] ptsΔ 0.000
- complex:cb:L15: n=16 胜率 31.2% xgΔ 0.066 [-0.041,0.199] xgAΔ 0.127 [-0.046,0.403] ptsΔ 0.000
- complex:cb:L20: n=16 胜率 31.2% xgΔ 0.066 [-0.041,0.199] xgAΔ 0.126 [-0.046,0.451] ptsΔ 0.000
- complex:cm:L5: n=16 胜率 25.0% xgΔ 0.088 [-0.063,0.326] xgAΔ 0.035 [-0.028,0.133] ptsΔ -0.125
- complex:cm:L10: n=16 胜率 37.5% xgΔ 0.085 [-0.095,0.280] xgAΔ 0.123 [-0.056,0.336] ptsΔ 0.313
- complex:cm:L15: n=16 胜率 37.5% xgΔ 0.105 [-0.048,0.294] xgAΔ 0.142 [-0.028,0.324] ptsΔ 0.313
- complex:cm:L20: n=16 胜率 37.5% xgΔ 0.105 [-0.044,0.281] xgAΔ 0.142 [-0.024,0.336] ptsΔ 0.313
- complex:w:L5: n=16 胜率 31.2% xgΔ -0.011 [-0.032,0.000] xgAΔ 0.018 [0.000,0.054] ptsΔ -0.062
- complex:w:L10: n=16 胜率 31.2% xgΔ -0.011 [-0.032,0.000] xgAΔ 0.018 [0.000,0.054] ptsΔ -0.062
- complex:w:L15: n=16 胜率 31.2% xgΔ -0.062 [-0.178,0.001] xgAΔ 0.023 [-0.010,0.069] ptsΔ -0.062
- complex:w:L20: n=16 胜率 37.5% xgΔ 0.031 [-0.137,0.217] xgAΔ 0.139 [0.004,0.345] ptsΔ 0.063
- complex:gk:L5: n=16 胜率 31.2% xgΔ 0.000 [0.000,0.000] xgAΔ -0.008 [-0.009,-0.007] ptsΔ 0.000
- complex:gk:L10: n=16 胜率 31.2% xgΔ 0.000 [0.000,0.000] xgAΔ -0.018 [-0.021,-0.016] ptsΔ 0.000
- complex:gk:L15: n=16 胜率 31.2% xgΔ 0.000 [0.000,0.000] xgAΔ -0.029 [-0.032,-0.025] ptsΔ 0.000
- complex:gk:L20: n=16 胜率 31.2% xgΔ -0.011 [-0.033,0.000] xgAΔ -0.032 [-0.047,-0.010] ptsΔ 0.063
### complex fast
- complex:st:L5: n=80 胜率 41.2% xgΔ 0.012 [-0.039,0.063] xgAΔ 0.038 [0.009,0.077] ptsΔ 0.000
- complex:st:L10: n=80 胜率 41.2% xgΔ 0.077 [-0.008,0.173] xgAΔ 0.027 [-0.036,0.088] ptsΔ 0.013
- complex:st:L15: n=80 胜率 41.2% xgΔ 0.088 [0.011,0.184] xgAΔ 0.027 [-0.046,0.088] ptsΔ 0.025
- complex:st:L20: n=80 胜率 41.2% xgΔ 0.082 [-0.002,0.184] xgAΔ 0.024 [-0.042,0.084] ptsΔ 0.025
- complex:cb:L5: n=80 胜率 41.2% xgΔ -0.018 [-0.082,0.036] xgAΔ -0.003 [-0.086,0.079] ptsΔ 0.013
- complex:cb:L10: n=80 胜率 40.0% xgΔ -0.046 [-0.131,0.036] xgAΔ 0.002 [-0.091,0.088] ptsΔ -0.012
- complex:cb:L15: n=80 胜率 38.8% xgΔ -0.060 [-0.153,0.020] xgAΔ 0.015 [-0.077,0.097] ptsΔ -0.050
- complex:cb:L20: n=80 胜率 40.0% xgΔ -0.046 [-0.136,0.032] xgAΔ -0.015 [-0.102,0.070] ptsΔ -0.012
- complex:cm:L5: n=80 胜率 42.5% xgΔ -0.010 [-0.115,0.086] xgAΔ -0.023 [-0.084,0.034] ptsΔ 0.063
- complex:cm:L10: n=80 胜率 40.0% xgΔ -0.051 [-0.156,0.051] xgAΔ -0.075 [-0.164,0.009] ptsΔ -0.012
- complex:cm:L15: n=80 胜率 38.8% xgΔ -0.050 [-0.174,0.084] xgAΔ -0.101 [-0.207,-0.002] ptsΔ -0.037
- complex:cm:L20: n=80 胜率 41.2% xgΔ -0.018 [-0.165,0.137] xgAΔ -0.142 [-0.282,-0.017] ptsΔ 0.013
- complex:w:L5: n=80 胜率 42.5% xgΔ -0.005 [-0.021,0.008] xgAΔ -0.024 [-0.069,0.005] ptsΔ 0.050
- complex:w:L10: n=80 胜率 45.0% xgΔ -0.010 [-0.037,0.011] xgAΔ -0.050 [-0.102,-0.007] ptsΔ 0.125
- complex:w:L15: n=80 胜率 45.0% xgΔ 0.065 [-0.045,0.182] xgAΔ -0.027 [-0.115,0.079] ptsΔ 0.113
- complex:w:L20: n=80 胜率 45.0% xgΔ 0.042 [-0.069,0.171] xgAΔ -0.020 [-0.133,0.090] ptsΔ 0.100
- complex:gk:L5: n=80 胜率 42.5% xgΔ -0.042 [-0.146,0.038] xgAΔ -0.006 [-0.085,0.080] ptsΔ 0.063
- complex:gk:L10: n=80 胜率 45.0% xgΔ 0.010 [-0.135,0.154] xgAΔ -0.029 [-0.174,0.116] ptsΔ 0.138
- complex:gk:L15: n=80 胜率 47.5% xgΔ 0.059 [-0.073,0.195] xgAΔ -0.040 [-0.194,0.110] ptsΔ 0.200
- complex:gk:L20: n=80 胜率 50.0% xgΔ 0.042 [-0.109,0.195] xgAΔ -0.091 [-0.257,0.067] ptsΔ 0.225

## §七 默契/技能/特性/球风烙印/天气/设施
### chemistry
- chem:50: fast xgΔ 0.210 [-0.016,0.423] xgAΔ -0.091 | pes xgΔ 0.174 [-0.115,0.466] xgAΔ 0.228 | trigF through_ball:25 | trigP through_ball:51
- chem:80: fast xgΔ 0.238 [-0.006,0.477] xgAΔ -0.334 | pes xgΔ 0.366 [0.040,0.694] xgAΔ -0.019 | trigF through_ball:26 | trigP through_ball:55
- chem:100: fast xgΔ 0.267 [0.044,0.504] xgAΔ -0.383 | pes xgΔ 0.475 [0.045,0.894] xgAΔ 0.004 | trigF through_ball:27 | trigP through_ball:59
- chem:duo:one_two_wall: fast xgΔ -0.053 [-0.192,0.078] xgAΔ -0.017 | pes xgΔ 0.054 [0.000,0.161] xgAΔ 0.016 | trigF through_ball:29 | trigP through_ball:50
### skill
- skill:through_ball:none: fast xgΔ 0.029 [-0.041,0.111] xgAΔ -0.005 | pes xgΔ 0.069 [-0.119,0.326] xgAΔ 0.059 | trigF through_ball:105 | trigP through_ball:132
- skill:through_ball:gold: fast xgΔ -0.084 [-0.266,0.074] xgAΔ -0.042 | pes xgΔ 0.171 [-0.124,0.504] xgAΔ 0.044 | trigF through_ball:95 | trigP through_ball:115
- skill:through_ball:rainbow: fast xgΔ -0.061 [-0.239,0.114] xgAΔ -0.055 | pes xgΔ 0.171 [-0.141,0.471] xgAΔ 0.044 | trigF through_ball:94 | trigP through_ball:115
- skill:wing_cross:none: fast xgΔ 0.058 [-0.007,0.141] xgAΔ -0.045 | pes xgΔ 0.002 [0.000,0.006] xgAΔ 0.001 | trigF wing_cross:54,through_ball:31 | trigP through_ball:46,wing_cross:78
- skill:wing_cross:rainbow: fast xgΔ -0.043 [-0.184,0.113] xgAΔ -0.075 | pes xgΔ 0.140 [-0.159,0.450] xgAΔ -0.065 | trigF wing_cross:63,through_ball:31 | trigP wing_cross:67,through_ball:43
- skill:iron_lung:none: fast xgΔ 0.082 [-0.130,0.296] xgAΔ 0.047 | pes xgΔ 0.066 [-0.204,0.335] xgAΔ 0.021 | trigF through_ball:24 | trigP through_ball:51
- skill:iron_lung:rainbow: fast xgΔ 0.127 [-0.125,0.366] xgAΔ -0.005 | pes xgΔ 0.174 [-0.170,0.524] xgAΔ 0.146 | trigF through_ball:19 | trigP through_ball:56
- skill:cb_intercept:none: fast xgΔ 0.027 [-0.078,0.114] xgAΔ -0.092 | pes xgΔ 0.168 [-0.102,0.470] xgAΔ 0.353 | trigF cb_intercept:315,through_ball:29 | trigP cb_intercept:426,through_ball:31
- skill:cb_intercept:rainbow: fast xgΔ -0.010 [-0.193,0.149] xgAΔ -0.085 | pes xgΔ 0.301 [-0.030,0.619] xgAΔ -0.063 | trigF cb_intercept:366,through_ball:21 | trigP cb_intercept:494,through_ball:59
- skill:st_breakaway:none: fast xgΔ 0.017 [0.000,0.051] xgAΔ 0.005 | pes xgΔ 0.028 [-0.197,0.363] xgAΔ 0.022 | trigF through_ball:31,st_breakaway:3 | trigP st_breakaway:221,through_ball:48
- skill:st_breakaway:rainbow: fast xgΔ -0.055 [-0.213,0.100] xgAΔ -0.075 | pes xgΔ 0.258 [-0.051,0.583] xgAΔ 0.031 | trigF through_ball:31,st_breakaway:3 | trigP st_breakaway:216,through_ball:44
- skill:sh_box_defense:none: fast xgΔ 0.012 [-0.083,0.104] xgAΔ -0.059 | pes xgΔ 0.039 [-0.110,0.186] xgAΔ -0.003 | trigF sh_box_defense:66,through_ball:33 | trigP sh_box_defense:318,through_ball:58
- skill:sh_box_defense:rainbow: fast xgΔ -0.116 [-0.283,0.053] xgAΔ 0.005 | pes xgΔ 0.192 [-0.048,0.452] xgAΔ 0.236 | trigF sh_box_defense:74,through_ball:32 | trigP sh_box_defense:344,through_ball:44
- skill:through_ball:squad: fast xgΔ 0.047 [-0.035,0.138] xgAΔ 0.036 | pes xgΔ 0.068 [-0.146,0.376] xgAΔ 0.002 | trigF through_ball:115 | trigP through_ball:306
- skill:wing_cross:squad: fast xgΔ 0.059 [-0.007,0.145] xgAΔ -0.042 | pes xgΔ 0.002 [0.000,0.006] xgAΔ 0.001 | trigF wing_cross:76,through_ball:30 | trigP through_ball:46,wing_cross:87
- skill:iron_lung:squad: fast xgΔ 0.082 [-0.157,0.315] xgAΔ 0.047 | pes xgΔ 0.066 [-0.197,0.331] xgAΔ 0.021 | trigF through_ball:24 | trigP through_ball:51
- skill:cb_intercept:squad: fast xgΔ -0.124 [-0.263,0.012] xgAΔ -0.028 | pes xgΔ 0.018 [-0.285,0.286] xgAΔ 0.043 | trigF cb_intercept:4345,through_ball:31 | trigP cb_intercept:1625,through_ball:55
- skill:st_breakaway:squad: fast xgΔ 0.062 [-0.017,0.146] xgAΔ 0.028 | pes xgΔ 0.012 [-0.207,0.314] xgAΔ -0.012 | trigF st_breakaway:97,through_ball:31 | trigP st_breakaway:285,through_ball:49
- skill:sh_box_defense:squad: fast xgΔ -0.077 [-0.206,0.052] xgAΔ -0.014 | pes xgΔ 0.204 [-0.002,0.419] xgAΔ -0.019 | trigF sh_box_defense:418,through_ball:35 | trigP sh_box_defense:1036,through_ball:46
- skill:through_ball:dup: fast xgΔ 0.029 [-0.045,0.106] xgAΔ -0.005 | pes xgΔ 0.069 [-0.119,0.326] xgAΔ 0.059 | trigF through_ball:105 | trigP through_ball:132 | dupInstancesF 480 | dupInstancesP 96
- skill:lg_pass_vision: fast xgΔ -0.080 [-0.258,0.095] xgAΔ -0.096 | pes xgΔ 0.180 [-0.129,0.484] xgAΔ 0.131 | trigF lg_pass_vision:75,through_ball:28 | trigP lg_pass_vision:99,through_ball:46
### trait
- trait:finisher: fast xgΔ -0.163 [-0.349,0.035] xgAΔ 0.271 | pes xgΔ -0.046 [-0.362,0.284] xgAΔ 0.061 | trigF through_ball:26 | trigP through_ball:56
- trait:metronome: fast xgΔ 0.048 [-0.206,0.284] xgAΔ 0.043 | pes xgΔ 0.085 [-0.178,0.345] xgAΔ 0.300 | trigF through_ball:35 | trigP through_ball:72
- trait:wall: fast xgΔ -0.184 [-0.386,0.029] xgAΔ 0.132 | pes xgΔ 0.110 [-0.134,0.361] xgAΔ 0.270 | trigF through_ball:24 | trigP through_ball:54
- trait:pace: fast xgΔ -0.123 [-0.337,0.095] xgAΔ 0.215 | pes xgΔ 0.002 [-0.400,0.459] xgAΔ 0.289 | trigF through_ball:21 | trigP through_ball:51
- trait:engine: fast xgΔ -0.105 [-0.290,0.092] xgAΔ -0.012 | pes xgΔ 0.018 [-0.257,0.254] xgAΔ 0.256 | trigF through_ball:25 | trigP through_ball:59
- trait:crosser: fast xgΔ -0.026 [-0.230,0.190] xgAΔ 0.148 | pes xgΔ -0.036 [-0.349,0.250] xgAΔ 0.299 | trigF through_ball:24 | trigP through_ball:53
### imprint
- imprint:box-rebound: fast xgΔ 0.001 [0.000,0.001] xgAΔ 0.000 | pes xgΔ 0.000 [0.000,0.001] xgAΔ 0.000 | trigF through_ball:32 | trigP through_ball:48 | imprintF {'ST': 4}
- imprint:box-wall: fast xgΔ -0.062 [-0.159,0.025] xgAΔ 0.000 | pes xgΔ 0.033 [-0.056,0.159] xgAΔ 0.140 | trigF through_ball:30 | trigP through_ball:53 | imprintF {'CB': 14}
- imprint:claim-cross: fast xgΔ 0.000 [0.000,0.000] xgAΔ 0.000 | pes xgΔ -0.046 [-0.099,-0.003] xgAΔ 0.042 | trigF through_ball:32 | trigP through_ball:46 | imprintF {'GK': 12}
- imprint:final-through: fast xgΔ -0.072 [-0.276,0.124] xgAΔ -0.125 | pes xgΔ 0.000 [0.000,0.000] xgAΔ 0.000 | trigF through_ball:25 | trigP through_ball:48 | imprintF {'CM': 2}
### weather
- weather:rain: fast xgΔ -0.014 [-0.076,0.047] xgAΔ -0.014 | pes xgΔ 0.183 [-0.108,0.445] xgAΔ 0.183 | 进球/场 4.38/2.62 传球成功率 81.0/71.2 | trigF through_ball:28 | trigP through_ball:54
- weather:snow: fast xgΔ 0.000 [0.000,0.000] xgAΔ 0.000 | pes xgΔ 0.332 [-0.015,0.763] xgAΔ 0.332 | 进球/场 4.45/3.25 传球成功率 80.8/71.4 | trigF through_ball:32 | trigP through_ball:82
- weather:sandstorm: fast xgΔ -0.021 [-0.177,0.122] xgAΔ -0.021 | pes xgΔ 0.073 [-0.192,0.369] xgAΔ 0.073 | 进球/场 4.60/1.50 传球成功率 80.7/70.9 | trigF through_ball:28 | trigP through_ball:66
- weather:wind8: fast xgΔ 0.058 [-0.067,0.182] xgAΔ 0.058 | pes xgΔ 0.029 [-0.404,0.443] xgAΔ 0.029 | 进球/场 4.38/1.88 传球成功率 80.4/70.8 | trigF through_ball:38 | trigP through_ball:50
- weather:mud: fast xgΔ 0.075 [-0.169,0.323] xgAΔ 0.075 | pes xgΔ -0.080 [-0.406,0.256] xgAΔ -0.080 | 进球/场 4.62/2.25 传球成功率 80.8/70.4 | trigF through_ball:30 | trigP through_ball:46
- weather:hot34: fast xgΔ 0.014 [-0.222,0.237] xgAΔ 0.014 | pes xgΔ 0.157 [-0.123,0.469] xgAΔ 0.157 | 进球/场 4.22/2.38 传球成功率 81.5/71.5 | trigF through_ball:20 | trigP through_ball:72
### facility
- facility:weatherStage:10: fast xgΔ -0.006 [-0.051,0.042] xgAΔ -0.008 | pes xgΔ 0.227 [-0.012,0.492] xgAΔ 0.192 | 进球/场 4.39/2.50 传球成功率 80.9/71.4 | trigF through_ball:28 | trigP through_ball:54
- facility:weatherStage:20: fast xgΔ -0.006 [-0.053,0.042] xgAΔ -0.008 | pes xgΔ -0.092 [-0.335,0.132] xgAΔ -0.038 | 进球/场 4.39/2.19 传球成功率 80.9/71.0 | trigF through_ball:28 | trigP through_ball:60
- facility:weatherStage:25: fast xgΔ -0.005 [-0.028,0.018] xgAΔ -0.023 | pes xgΔ 0.126 [-0.150,0.427] xgAΔ -0.087 | 进球/场 4.44/2.62 传球成功率 80.9/70.9 | trigF through_ball:29 | trigP through_ball:64
- facility:stadium:10: fast xgΔ 0.138 [-0.004,0.286] xgAΔ -0.122 | pes xgΔ 0.095 [-0.055,0.287] xgAΔ 0.028 | 进球/场 4.34/2.06 传球成功率 81.2/71.7 | trigF through_ball:24 | trigP through_ball:56
- facility:stadium:25: fast xgΔ 0.237 [0.063,0.433] xgAΔ -0.052 | pes xgΔ 0.095 [-0.071,0.239] xgAΔ 0.040 | 进球/场 4.14/2.69 传球成功率 80.9/72.3 | trigF through_ball:23 | trigP through_ball:51

## §七 位置泄漏探针（ST 馆 Lv20 vs 同阵型基线）
- 4-4-2（2 前锋）：pes xgΔ 0.062 ptsΔ 0.063；fast xgΔ 0.056 ptsΔ 0.013
- 4-1-4-1（1 前锋）：pes xgΔ -0.003 ptsΔ 0.250；fast xgΔ 0.068 ptsΔ 0.038

## §七 技能品阶配对差（同种子；xgA 差，95% bootstrap CI）
- skill-through_ball-gold − skill-through_ball-none（pes）：xgΔ 0.102 [-0.166, 0.364]，n=16
- skill-through_ball-gold − skill-through_ball-none（fast）：xgΔ -0.113 [-0.281, 0.043]，n=80
- skill-through_ball-rainbow − skill-through_ball-none（pes）：xgΔ 0.102 [-0.175, 0.389]，n=16
- skill-through_ball-rainbow − skill-through_ball-none（fast）：xgΔ -0.09 [-0.256, 0.065]，n=80
- skill-through_ball-dup − skill-through_ball-none（pes）：xgΔ 0 [0, 0]，n=16
- skill-through_ball-dup − skill-through_ball-none（fast）：xgΔ 0 [0, 0]，n=80
- skill-wing_cross-rainbow − skill-wing_cross-none（pes）：xgΔ 0.138 [-0.173, 0.435]，n=16
- skill-wing_cross-rainbow − skill-wing_cross-none（fast）：xgΔ -0.101 [-0.264, 0.073]，n=80
- skill-cb_intercept-rainbow − skill-cb_intercept-none（pes）：xgΔ 0.133 [-0.256, 0.587]，n=16
- skill-cb_intercept-rainbow − skill-cb_intercept-none（fast）：xgΔ -0.037 [-0.213, 0.129]，n=80
- skill-st_breakaway-rainbow − skill-st_breakaway-none（pes）：xgΔ 0.23 [-0.063, 0.532]，n=16
- skill-st_breakaway-rainbow − skill-st_breakaway-none（fast）：xgΔ -0.072 [-0.226, 0.082]，n=80
- skill-sh_box_defense-rainbow − skill-sh_box_defense-none（pes）：xgΔ 0.153 [-0.052, 0.357]，n=16
- skill-sh_box_defense-rainbow − skill-sh_box_defense-none（fast）：xgΔ -0.128 [-0.29, 0.048]，n=80

## §七 技能/烙印触发位置分布（实测 triggerByPosition / imprintByPosition）
- skill-cb_intercept-rainbow（pes）：技能触发 {"cb_intercept":{"CB":494}}；烙印触发 {}
- skill-cb_intercept-rainbow（fast）：技能触发 {"cb_intercept":{"CB":366}}；烙印触发 {}
- skill-st_breakaway-squad（pes）：技能触发 {"st_breakaway":{"CM":3,"W":61,"ST":221}}；烙印触发 {}
- skill-st_breakaway-squad（fast）：技能触发 {"st_breakaway":{"W":82,"CM":10,"ST":5}}；烙印触发 {}
- skill-sh_box_defense-squad（pes）：技能触发 {"sh_box_defense":{"W":394,"CB":327,"CM":313,"ST":2}}；烙印触发 {}
- skill-sh_box_defense-squad（fast）：技能触发 {"sh_box_defense":{"W":235,"CB":67,"CM":87,"GK":29}}；烙印触发 {}
- imprint-box-wall（pes）：技能触发 {}；烙印触发 {"CB":5}
- imprint-box-wall（fast）：技能触发 {}；烙印触发 {"CB":14}
- imprint-claim-cross（pes）：技能触发 {}；烙印触发 {"GK":1}
- imprint-claim-cross（fast）：技能触发 {}；烙印触发 {"GK":12}

## §七 专项馆字段接线审计（src/game 中除 position-complex.ts 与测试外的引用次数）
- `exec`: engineRefs=27 
- `stBoxOnTarget`: engineRefs=1 
- `stPressRelief`: engineRefs=2 
- `stOneVOneBoost`: engineRefs=1 
- `stBoxVolleyGoal`: engineRefs=1 
- `cbBoxBlock`: engineRefs=1 
- `cbCleanTackle`: engineRefs=1 
- `cbAerialDef`: engineRefs=1 
- `cbCoverIntercept`: engineRefs=1 
- `cmPressPass`: engineRefs=1 
- `cmSecondBall`: engineRefs=1 
- `cmThroughLong`: engineRefs=1 
- `cmTransitionPass`: engineRefs=1 
- `wCrossAcc`: engineRefs=1 
- `wStaminaScale`: engineRefs=0 （未接线：里程碑文案存在但引擎从不读取）
- `wWideDribble`: engineRefs=1 
- `wCrossAssist`: engineRefs=0 （未接线：里程碑文案存在但引擎从不读取）
- `gkParryReduction`: engineRefs=0 （未接线：里程碑文案存在但引擎从不读取）
- `gkLongShotSave`: engineRefs=1 
- `gkCrossClaim`: engineRefs=1 
- `gkOneVOneSave`: engineRefs=1 

## §七 两翼馆体力减免探针（按位置终场体力，PES n=16 / fast n=80）
- baseline-neutral pes: W=29.65 Δvs基线=0；全队均值 59.84
- baseline-neutral fast: W=6.27 Δvs基线=0；全队均值 56.80
- complex:w:L10 pes: W=29.64 Δvs基线=-0.01；全队均值 59.82
- complex:w:L10 fast: W=6.44 Δvs基线=0.17；全队均值 56.86
- complex:w:L20 pes: W=29.66 Δvs基线=0.01；全队均值 59.84
- complex:w:L20 fast: W=6.57 Δvs基线=0.3；全队均值 56.97

## 源码审计（本次工作树实时扫描，file:line）
### positionComplex（五大专项馆）
两套引擎都通过共享结算内核 SettlementKernel 的 positionComplexOf 钩子读取；PES 另有边路体力减免直连 sim.ts。
- src/game/match/resolution.ts:14 `import { positionComplexBonusFor } from '../position-complex.ts'`
- src/game/match/resolution.ts:315 `const b = positionComplexBonusFor(atkComplex, carrier.position)`
- src/game/match/resolution.ts:335 `const b = positionComplexBonusFor(defComplex, main.position)`
- src/game/match/resolution.ts:719 `const b = positionComplexBonusFor(atkComplex, 'W')`
- src/game/match/resolution.ts:724 `const b = positionComplexBonusFor(defComplex, 'CB')`
- src/game/match/resolution.ts:1378 `const b = positionComplexBonusFor(atkComplex, 'ST')`
- src/game/match/resolution.ts:1390 `const gkb = positionComplexBonusFor(defComplex, 'GK')`
- src/game/match/resolution.ts:1399 `const cbb = positionComplexBonusFor(defComplex, 'CB')`
- src/game/pes/settle.ts:193 `positionComplexOf: (side) => self.game.teams[side === 'home' ? 0 : 1].positionComplex,`
- src/game/pes/sim.ts:199 `positionComplex?: Partial<Record<import('../types.ts').PositionFacilityId, number>>`
- src/game/pes/sim.ts:434 `...(init.positionComplex && Object.keys(init.positionComplex).length ? { positionComplex: { ...init.positionComplex } } : {}),`
- src/game/pes/sim.ts:4865 `const wLv = p.role === 'W' ? (this.teams[p.ti].positionComplex?.w ?? 0) : 0`
### chemistry（双人默契/羁绊）
pairChemistry/chemistryBondBonusPct 在共享结算内核里参与传球与射门评分。
- src/game/match/resolution.ts:13 `import { CHEMISTRY_PASS_CROSS_FACTOR, CHEMISTRY_PASS_LONG_FACTOR, CHEMISTRY_PASS_MAX_BONUS } from '../chemistry.ts'`
- src/game/match/resolution.ts:282 `c += CHEMISTRY_PASS_MAX_BONUS * clamp(cooperation, 0, 100) / 100 * (type === 'long' ? CHEMISTRY_PASS_LONG_FACTOR : type === 'cross' ? CHEMISTRY_PASS_CROSS_FACTO`
- src/game/match/resolution.ts:130 `export type KernelRatings = Pick<MatchRatings, 'eff' | 'traitConditionMet'> & Partial<Pick<MatchRatings, 'pairChemistry' | 'chemistryBondBonusPct' | 'matchProgr`
- src/game/match/resolution.ts:284 `if (!this.hooks.legacyRules && this.ratings.chemistryBondBonusPct) {`
- src/game/match/resolution.ts:297 `const atkBondPct = this.ratings.chemistryBondBonusPct(carrier, passEffects, (mate) => mate.sourceId === receiver.sourceId)`
- src/game/match/resolution.ts:303 `defBondPct += this.ratings.chemistryBondBonusPct(main, ['offside_cut'])`
- src/game/match/resolution.ts:306 `defBondPct += this.ratings.chemistryBondBonusPct(main, ['counter_press'], (mate) => distance(main, mate) <= 18)`
- src/game/match/resolution.ts:696 `if (this.ratings.chemistryBondBonusPct) {`
- src/game/match/ratings.ts:72 `pairChemistry(a: MatchPlayerState, b: MatchPlayerState): number {`
### skills（技能）
技能的触发/生效由共享内核 markSkill 记录；skillStats 里 conditions/applied 是本报告的实测触发来源。
- src/game/match/resolution.ts:132 `/** 内核对调用方的依赖：技能触发统计（只在 markSkills 为真时调用）和旧存档规则开关。 */`
- src/game/match/resolution.ts:134 `markSkill(player: MatchPlayerState, skillId: SkillId, condition: boolean, applied: boolean): void`
- src/game/match/resolution.ts:159 `if (effect && mark) this.hooks.markSkill(effect.player, effect.id, true, true)`
- src/game/match/resolution.ts:212 `markSkills: boolean,`
- src/game/match/resolution.ts:240 `if (markSkills && carrier.skills.includes('lg_vision_master')) {`
- src/game/match/resolution.ts:241 `this.hooks.markSkill(carrier, 'lg_vision_master', true, true)`
- src/game/pes/settle.ts:186 `markSkill: (player, skillId, condition, applied) => this.markSkill(player, skillId, condition, applied),`
- src/game/pes/settle.ts:296 `private markSkill(player: MatchPlayerState, skillId: SkillId, condition: boolean, applied: boolean): void {`
- src/game/pes/settle.ts:328 `this.markSkill(player, 'lg_second_win', true, true)`
### traits（专属特性）
MatchRatings.eff 读取 traitConditionMet，两套引擎共用同一评分器。
- src/game/match/ratings.ts:172 `if (star?.kind === 'attr' && star.attr === key && this.traitConditionMet(player, star.when, ctx) && this.traitRoll(player, 'attr', star.chance)) value += star.b`
- src/game/match/ratings.ts:193 `if ((key === 'composure' || key === 'decisions') && player.skills.includes('sh_aux_comeback') && this.traitConditionMet(player, 'behind', ctx)) {`
- src/game/match/ratings.ts:196 `if ((key === 'defPos' || key === 'anticipation') && player.skills.includes('sh_aux_hold_lead') && this.traitConditionMet(player, 'ahead', ctx)) {`
- src/game/match/ratings.ts:199 `if ((key === 'composure' || key === 'acceleration') && player.skills.includes('sh_aux_late_surge') && this.traitConditionMet(player, 'late', ctx)) {`
- src/game/match/ratings.ts:202 `if ((key === 'anticipation' || key === 'firstTouch') && player.skills.includes('sh_aux_fast_start') && this.traitConditionMet(player, 'early', ctx)) {`
- src/game/match/engine.ts:1422 `return (this.ratingsCache ??= new MatchRatings(() => this.state, () => this.durationSeconds))`
- src/game/pes/settle.ts:183 `this.ratings = new MatchRatings(() => this.game, () => this.game.durationSeconds)`
### styleImprint（球风烙印）
快速引擎在结算内核里读 styleImprint；PES 另有接球/摘高球的烙印钩子。
- src/game/match/resolution.ts:30 `import { styleImprintTier } from '../style-imprint.ts'`
- src/game/match/resolution.ts:125 `const tier = styleImprintTier(xp)`
- src/game/match/resolution.ts:347 `const bonus = halfTurnReceiveBonus(receiver.styleImprint!.xp)`
- src/game/match/resolution.ts:770 `const tier = styleImprintTier(defender.styleImprint!.xp)`
- src/game/match/resolution.ts:831 `const sealAngle = gk?.styleImprint?.id === 'seal-angle' && dist <= 15 && !opts.penalty && !opts.freeKick && !opts.header`
- src/game/match/resolution.ts:833 `&& this.classifyShotChance(shooter, opp, opts.point, opts).type === 'clear_chance' ? gk.styleImprint : undefined`
- src/game/pes/sim.ts:4570 `reach += this.contact.styleImprintReceiveReach?.(this, p, mt) ?? 0`
- src/game/pes/sim.ts:4697 `id = bonus ? this.contact?.gamePlayer?.(p.pid)?.styleImprint?.id : undefined`
### weather/surface/wind/temperature（天气环境）
环境只作用于空中球与接球/门将判定；PES 用 envPhysics 直接改物理。
- src/game/match/resolution.ts:36 `effectiveWeatherKeeperCatchDelta,`
- src/game/match/resolution.ts:37 `effectiveWeatherReceptionScale,`
- src/game/match/resolution.ts:1590 `const weatherScale = effectiveWeatherReceptionScale(baseWeatherScale, receiverTeam?.weatherStage, !!receiverTeam?.weatherHomeAdvantage)`
- src/game/match/resolution.ts:1702 `const wet = effectiveWeatherKeeperCatchDelta(baseWet, gkTeam?.weatherStage, !!gkTeam?.weatherHomeAdvantage)`
- src/game/pes/sim.ts:334 `private readonly envPhysics: MatchEnvironmentPhysics`
- src/game/pes/sim.ts:368 `this.envPhysics = matchEnvironmentPhysics(this.environment)`
- src/game/pes/sim.ts:395 `this.envPhysics = matchEnvironmentPhysics(this.environment)`
- src/game/pes/sim.ts:657 `const tempPace = effectiveTemperatureMoveScale(this.envPhysics.paceScale, team?.weatherStage, !!team?.weatherHomeAdvantage)`
- src/game/pes/sim.ts:663 `const physics = this.envPhysics`
### home facilities（球场阶段/训练基地阶段）
球场氛围只在主队评分里加；训练基地阶段减免恶劣天气惩罚（两引擎都读 team.weatherStage）。
- src/game/match/ratings.ts:18 `import { homeAtmosphereBonus } from '../economy.ts'`
- src/game/match/ratings.ts:168 `value += homeAtmosphereBonus(homeTeam.stadiumStage) * (this.stateOf().homeAtmosphereScale ?? 1)`
- src/game/match/resolution.ts:1590 `const weatherScale = effectiveWeatherReceptionScale(baseWeatherScale, receiverTeam?.weatherStage, !!receiverTeam?.weatherHomeAdvantage)`
- src/game/match/resolution.ts:1702 `const wet = effectiveWeatherKeeperCatchDelta(baseWet, gkTeam?.weatherStage, !!gkTeam?.weatherHomeAdvantage)`
- src/game/match/resolution.ts:1792 `!!team?.weatherHomeAdvantage,`
- src/game/match/resolution.ts:1889 `!!attacking.weatherHomeAdvantage,`
- src/game/pes/sim.ts:197 `weatherHomeAdvantage?: boolean`
- src/game/pes/sim.ts:433 `...(side === 'home' && init.weatherHomeAdvantage ? { weatherHomeAdvantage: true } : {}),`
- src/game/pes/sim.ts:657 `const tempPace = effectiveTemperatureMoveScale(this.envPhysics.paceScale, team?.weatherStage, !!team?.weatherHomeAdvantage)`
- src/game/pes/sim.ts:669 `return playerEnvironmentStartScale(physics.playerStartScale, this.environment.surface, holder, team?.weatherStage, !!team?.weatherHomeAdvantage)`

## 复现命令（仓库根目录）
```bash
# 1) 分片跑全部格子（每格 PES n=16、fast n=80；断点续跑，重跑只补缺失种子）
for i in 0 1 2 3; do npx tsx scripts/s6-balance/matrices.ts --seed=20261218 --n-pes=8 --n-fast=40 --shard=$i/4 & done; wait
for i in 0 1 2; do npx tsx scripts/s6-balance/s6-systems.ts --seed=20261218 --n-pes=8 --n-fast=40 --shard=$i/3 & done; wait
# 2) 汇总（不再跑比赛，只聚合磁盘上的 cell；写 matrices.json / systems.json / CSV）
npx tsx scripts/s6-balance/matrices.ts --seed=20261218 --n-pes=8 --n-fast=40
npx tsx scripts/s6-balance/s6-systems.ts --seed=20261218 --n-pes=8 --n-fast=40
# 3) 自检（确定性 / 与 match-job 口径一致 / 重复技能 / 统计工具）
npx tsx scripts/s6-balance/systems-selftest.ts
```
