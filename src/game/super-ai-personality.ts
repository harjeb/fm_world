import { legendCoachForClub } from './legend-coaches.ts'
import { temperatureBandOf } from './match/environment.ts'
import { matchPlanConditionFactor, type MatchPlanId } from './pes/match-plan.ts'
import type { StyleId } from './pes/tactics.ts'
import { hashString } from './rng.ts'
import type { Position } from './types.ts'

type Preference = 'potential' | 'prime' | 'experience'
function profile(label: string, style: StyleId, plan: MatchPlanId, restBelow: number, position: Position,
  preference: Preference, tactics: string, recruitment: string, voice: string) {
  return { label, style, plan, restBelow, position, preference, tactics, recruitment, voice }
}

// The permanent club keys match the legend registry. Profiles are preferences, never skill bonuses.
const PROFILES = {
  ai_01: profile('沉着领袖', 'fluidCounter', 'lateSiege', 62, 'ST', 'experience',
    '信任核心，僵局中留一名终结者后手。', '看重关键战经验和禁区终结能力。', '言简意赅，胜利归功球员，输球自己担责。'),
  ai_02: profile('传控完美主义者', 'control', 'controlTempo', 72, 'CM', 'prime',
    '用耐心倒脚拉开防线，领先后仍要控制中场。', '优先能在压迫下转身出球的技术型中场。', '冷静而挑剔，赢球也会谈站位和传球选择。'),
  ai_03: profile('温和统帅', 'control', 'protectLead', 69, 'CM', 'experience',
    '保持三线距离，失球后先恢复队形。', '偏爱攻守兼备、能补位的成熟中场。', '谦和，点名表扬默默补位的队员，不找替罪羊。'),
  ai_04: profile('激情煽动家', 'highPress', 'highPressBlitz', 76, 'W', 'prime',
    '前场丢球立刻反抢，落后时主动提速。', '优先能反复冲刺和回追的边路球员。', '热情直率，用短句鼓舞看台，逆境中也敢叫阵。'),
  ai_05: profile('强硬革新派', 'verticalTiki', 'fastStart', 73, 'CM', 'prime',
    '从后场顶住逼抢，突然加速打穿中路。', '寻找敢在压力下向前传球的中场。', '立场鲜明，直接回应质疑，强调主动权。'),
  ai_06: profile('自由创造者', 'tikiTaka', 'allOutWin', 68, 'W', 'potential',
    '鼓励换位和一对一，平局时仍要寻找制胜球。', '愿意为擅长盘带的年轻球员留出位置。', '喜欢反问，用空间和跑动解释胜负。'),
  ai_07: profile('冷面心理战家', 'directCounter', 'counterTrap', 60, 'CB', 'experience',
    '让出无效控球，收紧中路，等对方压上后一击反攻。', '信任经验丰富、对抗稳定的中卫。', '克制幽默，擅长给对手施压，公开保护自己的球员。'),
  ai_08: profile('耐心伯乐', 'tikiTaka', 'controlTempo', 71, 'CM', 'potential',
    '给年轻人稳定的上场时间，鼓励连续短传配合。', '偏爱有成长空间的年轻组织者，不盲追成名球星。', '温和儒雅，复盘讲进步，失利时不责怪新人。'),
  ai_09: profile('冒险先锋', 'highPress', 'fastStart', 74, 'ST', 'prime',
    '开场就把防线推高，争取先声夺人。', '偏爱跑位积极、能参与反抢的前锋。', '自信外放，喜欢在赛前主动定调。'),
  ai_10: profile('节奏掌控者', 'control', 'protectLead', 66, 'CM', 'experience',
    '用中场连线稳住比赛，领先后减少无谓冒险。', '信任视野好、能调度两翼的中场老将。', '语气从容，常谈比赛的转折点。'),
  ai_11: profile('细节分析师', 'catenaccio', 'counterTrap', 70, 'CB', 'prime',
    '针对对手强侧封锁传球通道，留心已吃牌的防守者。', '偏好灵活、能承担多种职责的后卫。', '复盘善用具体对位，少说口号。'),
  ai_12: profile('老练务实派', 'catenaccio', 'protectLead', 62, 'CB', 'experience',
    '先确保中路安全，领先时让比赛慢下来。', '优先补强后防指挥者和稳定的门将。', '不争口舌，重视结果和比赛纪律。'),
  ai_13: profile('纪律教官', 'directCounter', 'twoGoalCushion', 68, 'CB', 'prime',
    '各线协同回收，反击时避免全队一拥而上。', '偏爱站位可靠、执行力强的后防球员。', '奖惩分明，肯定执行力，也会直言战术失误。'),
  ai_14: profile('肋部设计师', 'verticalTiki', 'controlTempo', 67, 'CM', 'prime',
    '用中场前插制造肋部人数优势。', '寻找能接应、传直塞又会后插上的中场。', '喜欢用生动比喻描述进攻线路。'),
  ai_15: profile('决胜猎手', 'directCounter', 'lateSiege', 61, 'ST', 'experience',
    '保持耐心，僵局时集中资源抢禁区落点。', '看重把握机会的成熟射手。', '言辞简短，强调耐心和最后一击。'),
  ai_16: profile('果敢变阵派', 'fluidCounter', 'fastStart', 70, 'W', 'potential',
    '抢到球就向纵深转移，鼓励两翼互换。', '偏爱能带球长途推进的年轻边锋。', '坦率好胜，敢于承认判断失误并提出改变。'),
  ai_17: profile('制空专家', 'longBall', 'wingBombard', 65, 'ST', 'prime',
    '争取高球第一点，中场围抢第二落点。', '倾向能背身支点、空中对抗占优的中锋。', '强调准备和对抗，不轻视弱旅。'),
  ai_18: profile('锋线导师', 'fluidCounter', 'lateSiege', 69, 'ST', 'potential',
    '让前锋轮换冲击防线，错失机会后继续鼓励。', '愿意耐心培养尚未成熟的年轻射手。', '语气亲切，主动为低迷的前锋减压。'),
  ai_19: profile('铁血队长', 'catenaccio', 'underdogGrind', 66, 'CB', 'potential',
    '优先稳住后场，遭遇强敌时保持紧凑。', '重点培养能指挥防线的年轻中卫。', '直截了当，强调团队责任与防守韧性。'),
  ai_20: profile('两翼突击手', 'wingPlay', 'wingBombard', 72, 'W', 'prime',
    '拉开宽度，两翼交替推进和传中。', '优先能套边、能传中的边路球员。', '语速感强，喜欢讲速度与突破。'),
}

const pool = Object.values(PROFILES)
export function superAiPersonality(clubId: string) {
  const assigned = Object.hasOwn(PROFILES, clubId)
    ? PROFILES[clubId as keyof typeof PROFILES]
    : pool[hashString(`super-ai-manager:${clubId}`) % pool.length]
  return { ...assigned, legend: legendCoachForClub(clubId)?.name }
}

type Profile = ReturnType<typeof superAiPersonality>

// Only order eligible prospects. Never modify CA, fees, availability or buying limits.
export function candidateFit(profile: Profile, player: { ca: number; pot: number; pos: string; age: number }): number {
  const role = player.pos === profile.position ? 5 : 0
  const ageFit = profile.preference === 'potential'
    ? player.age <= 23 ? Math.min(12, Math.max(0, player.pot - player.ca) * 0.4) : 0
    : profile.preference === 'experience' ? (player.age >= 27 && player.age <= 33 ? 4 : 0)
      : player.age >= 23 && player.age <= 29 ? 4 : 0
  return player.ca + role + ageFit
}

export function managerDefaults(profile: Profile, temperature?: number) {
  const band = temperatureBandOf(temperature)
  const heat = band === 'scorching' ? 8 : band === 'hot' ? 4 : 0
  const easeOff = band === 'scorching' && matchPlanConditionFactor(profile.plan) > 1
  return {
    tacticalStyle: profile.style,
    matchPlan: easeOff ? 'conserveStamina' as const : profile.plan,
    restBelow: Math.min(85, profile.restBelow + heat),
  }
}
