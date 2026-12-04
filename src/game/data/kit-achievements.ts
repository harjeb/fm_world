import type { AchievementCategory, AchievementDef } from '../achievements.ts'

function kitAchievement(
  id: string, category: AchievementCategory, title: string, desc: string,
  target: number, unit: string, progressOf: AchievementDef['progressOf'], hidden?: true,
): AchievementDef {
  return { id, category, title, desc, target, unit, reward: {}, progressOf, hidden }
}

export const KIT_ACHIEVEMENTS: readonly AchievementDef[] = [
  kitAchievement('kit_peak_clear_15', 'pve', '稳步登峰', '累计通关巅峰之路第 15 关', 15, '关', ctx => ctx.peakCleared),
  kitAchievement('kit_peak_clear_35', 'pve', '翻越险峰', '累计通关巅峰之路第 35 关', 35, '关', ctx => ctx.peakCleared),
  kitAchievement('kit_peak_clear_65', 'pve', '长路不息', '累计通关巅峰之路第 65 关', 65, '关', ctx => ctx.peakCleared),
  kitAchievement('kit_legend_wins_3', 'pve', '三星初现', '击败 3 支不同的传奇球队', 3, '队', ctx => ctx.legendWins),
  kitAchievement('kit_legend_wins_10', 'pve', '十强巡礼', '击败 10 支不同的传奇球队', 10, '队', ctx => ctx.legendWins),
  kitAchievement('kit_legend_wins_25', 'pve', '传奇巡征', '击败 25 支不同的传奇球队', 25, '队', ctx => ctx.legendWins),
  kitAchievement('kit_cards_5', 'training', '五张成册', '累计培养产出 5 张球员卡', 5, '张', ctx => ctx.trainedCards),
  kitAchievement('kit_cards_20', 'training', '工坊典藏', '累计培养产出 20 张球员卡', 20, '张', ctx => ctx.trainedCards),
  kitAchievement('kit_cards_50', 'training', '五十张答卷', '累计培养产出 50 张球员卡', 50, '张', ctx => ctx.trainedCards),
  kitAchievement('kit_youth_3', 'training', '三苗成材', '一线队同时拥有 3 名青训出身的球员（含临时征召）', 3, '人', ctx => ctx.promotedYouth),
  kitAchievement('kit_youth_8', 'training', '青训梯队', '一线队同时拥有 8 名青训出身的球员（含临时征召）', 8, '人', ctx => ctx.promotedYouth),
  kitAchievement('kit_facility_lv4', 'club', '先进训练基地', '将任意一座俱乐部设施升级至 4 级', 4, '级', ctx => ctx.maxFacilityLv),
  kitAchievement('kit_facilities_max_2', 'club', '双核基地', '拥有 2 座满级俱乐部设施', 2, '座', ctx => ctx.maxedFacilities),
  kitAchievement('kit_fans_3k', 'club', '主场歌声', '俱乐部球迷规模达到 3,000 人', 3_000, '人', ctx => ctx.fans),
  kitAchievement('kit_fans_25k', 'club', '看台沸腾', '俱乐部球迷规模达到 25,000 人', 25_000, '人', ctx => ctx.fans),
  kitAchievement('kit_league_wins_3', 'honors', '联赛初捷', '累计赢得 3 场联赛比赛', 3, '胜', ctx => ctx.season.leagueWins),
  kitAchievement('kit_league_wins_20', 'honors', '二十胜纪念', '累计赢得 20 场联赛比赛', 20, '胜', ctx => ctx.season.leagueWins),
  kitAchievement('kit_league_wins_60', 'honors', '六十胜纪念', '累计赢得 60 场联赛比赛', 60, '胜', ctx => ctx.season.leagueWins),
  kitAchievement('kit_trophies_3', 'honors', '三杯之夜', '累计赢得 3 座杯赛冠军奖杯', 3, '座', ctx => ctx.trophies),
  kitAchievement('kit_trophies_8', 'honors', '八杯荣光', '累计赢得 8 座杯赛冠军奖杯', 8, '座', ctx => ctx.trophies),
  kitAchievement('kit_team_goals_6', 'match_attack', '六球浪潮', '单场比赛全队打进 6 球及以上', 6, '球', ctx => ctx.match.maxTeamGoals, true),
  kitAchievement('kit_player_tackles_5', 'match_craft', '五次抢断', '单场比赛我方一名球员完成 5 次及以上抢断', 5, '断', ctx => ctx.match.maxPlayerTackles, true),
  kitAchievement('kit_shootout_wins_3', 'match_craft', '点球冷静派', '生涯累计赢得 3 场点球大战', 3, '次', ctx => ctx.match.shootoutWins, true),
  kitAchievement('kit_unbeaten_8', 'season_mastery', '八轮不败', '联赛连续 8 场保持不败', 8, '场', ctx => ctx.season.maxUnbeatenStreak, true),
  kitAchievement('kit_clean_streak_3', 'season_mastery', '三场铁幕', '联赛连续 3 场零封对手', 3, '场', ctx => ctx.season.maxCleanSheetStreak, true),
  kitAchievement('kit_win_streak_7', 'season_mastery', '七连胜浪潮', '联赛连续赢得 7 场比赛', 7, '胜', ctx => ctx.season.maxWinStreak, true),
]
