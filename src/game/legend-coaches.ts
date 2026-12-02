import type { AttrKey, GameState, TrainingSession } from './types.ts'
import type { TrainingActivityId } from './training-calendar.ts'

type CoachTier = 'gold' | 'rainbow'
export type CoachShoutCondition = 'always' | 'behind' | 'notLeading' | 'leading' | 'behindOrConceded' | 'conceded' | 'young' | 'booked'
type TrainingSkill = {
  name: string
  tier: CoachTier
  activities: readonly TrainingActivityId[]
  attrs: readonly AttrKey[]
  growth: number
  perfectBonus?: number
  maxAge?: number
  outfieldOnly?: boolean
}
type CommandSkill = {
  name: string
  tier: CoachTier
  condition: CoachShoutCondition
  multiplier: number
  attrs: readonly AttrKey[]
  /** 部分教练单独照顾门将；没有对应主属性则只享受基础喊话加成。 */
  keeperAttrs?: readonly AttrKey[]
  cap?: number
  minutes?: number
}
export type LegendCoach = { name: string; training: TrainingSkill; command: CommandSkill }

const training = (name: string, tier: CoachTier, growth: number, activities: TrainingSkill['activities'], attrs: TrainingSkill['attrs'], extras?: Pick<TrainingSkill, 'perfectBonus' | 'maxAge' | 'outfieldOnly'>): TrainingSkill => ({ name, tier, growth, activities, attrs, ...extras })
const command = (name: string, tier: CoachTier, condition: CoachShoutCondition, multiplier: number, attrs: CommandSkill['attrs'], extras?: Pick<CommandSkill, 'keeperAttrs' | 'cap' | 'minutes'>): CommandSkill => ({ name, tier, condition, multiplier, attrs, ...extras })

/** 按首批冠军联赛俱乐部的永久 ID 绑定，不随升降级、改名或球员转会改变。 */
export const LEGEND_COACHES: Readonly<Record<string, LegendCoach>> = {
  ai_01: { name: '齐达内', training: training('大场面工匠', 'rainbow', .10, ['shooting', 'free_kicks', 'goalkeeping'], ['shooting'], { perfectBonus: .03, outfieldOnly: true }), command: command('大场面', 'rainbow', 'notLeading', 1.55, ['shooting']) },
  ai_02: { name: '瓜迪奥拉', training: training('位置足球', 'rainbow', .40, ['passing', 'ball_control', 'gk_distribution'], ['passing', 'firstTouch']), command: command('传控指挥', 'gold', 'always', 1.30, ['passing']) },
  ai_03: { name: '海因克斯', training: training('全队联动', 'gold', .25, ['defending', 'pressing'], ['tackling', 'teamwork']), command: command('失球不乱', 'rainbow', 'conceded', 1.55, ['tackling', 'strength'], { keeperAttrs: ['handling'] }) },
  ai_04: { name: '克洛普', training: training('反抢发动机', 'gold', .25, ['pressing', 'explosive', 'interception'], ['tackling', 'acceleration', 'speed']), command: command('反扑号令', 'rainbow', 'behindOrConceded', 1.50, ['speed', 'acceleration']) },
  ai_05: { name: '路易斯·恩里克', training: training('高压出球', 'rainbow', .35, ['passing', 'ball_control'], ['passing', 'firstTouch']), command: command('继续施压', 'gold', 'notLeading', 1.40, ['passing', 'acceleration']) },
  ai_06: { name: '克鲁伊夫', training: training('盘带大师', 'rainbow', .50, ['dribbling', 'ball_control', 'explosive'], ['dribbling', 'firstTouch', 'agility']), command: command('主动破局', 'rainbow', 'notLeading', 1.50, ['dribbling', 'passing']) },
  ai_07: { name: '穆里尼奥', training: training('防守铁壁', 'rainbow', .40, ['defending', 'interception', 'duel'], ['tackling', 'defPos']), command: command('逆境动员', 'rainbow', 'behind', 3, ['shooting'], { cap: 14, minutes: 6 }) },
  ai_08: { name: '温格', training: training('慧眼育才', 'rainbow', .35, ['passing', 'dribbling', 'ball_control'], ['passing', 'dribbling'], { maxAge: 23 }), command: command('放手去踢', 'gold', 'young', 1.45, ['dribbling']) },
  ai_09: { name: '若热·热苏斯', training: training('压上接应', 'gold', .25, ['off_ball_runs', 'explosive'], ['acceleration', 'offBall']), command: command('抢回节奏', 'rainbow', 'behindOrConceded', 1.55, ['acceleration', 'shooting']) },
  ai_10: { name: '拉蒙·迪亚斯', training: training('中场连线', 'gold', .25, ['passing', 'long_passing'], ['passing', 'vision']), command: command('守住主动', 'rainbow', 'leading', 1.50, ['passing', 'strength']) },
  ai_11: { name: '图赫尔', training: training('封锁通道', 'rainbow', .35, ['duel', 'interception'], ['tackling', 'strength']), command: command('防线降温', 'gold', 'booked', 1.50, ['tackling'], { keeperAttrs: ['handling'] }) },
  ai_12: { name: '里皮', training: training('冠军细节', 'gold', .10, ['defending', 'interception', 'gk_saves'], ['tackling', 'reflexes'], { perfectBonus: .02 }), command: command('收束防线', 'rainbow', 'leading', 1.55, ['tackling'], { keeperAttrs: ['reflexes'] }) },
  ai_13: { name: '希茨菲尔德', training: training('阵线纪律', 'gold', .25, ['defending', 'interception'], ['tackling', 'defPos']), command: command('稳住后场', 'rainbow', 'conceded', 1.65, ['tackling'], { keeperAttrs: ['reflexes', 'handling'] }) },
  ai_14: { name: '斯帕莱蒂', training: training('肋部穿插', 'rainbow', .40, ['passing', 'off_ball_runs'], ['passing', 'offBall']), command: command('奖励执行', 'gold', 'leading', 1.40, ['dribbling', 'passing']) },
  ai_15: { name: '卡洛斯·比安奇', training: training('禁区猎手', 'gold', .25, ['shooting', 'off_ball_runs', 'goalkeeping'], ['shooting', 'offBall']), command: command('决胜从容', 'rainbow', 'notLeading', 1.50, ['shooting', 'strength']) },
  ai_16: { name: '马塞洛·加拉多', training: training('纵深转移', 'gold', .25, ['long_passing', 'off_ball_runs'], ['passing', 'acceleration']), command: command('纵深反击', 'rainbow', 'behind', 1.60, ['passing', 'speed']) },
  ai_17: { name: '阿贝尔·费雷拉', training: training('制空布置', 'gold', .25, ['aerial', 'corners'], ['strength', 'heading']), command: command('决胜守局', 'rainbow', 'leading', 1.55, ['strength', 'tackling'], { keeperAttrs: ['rushing'] }) },
  ai_18: { name: '鲁伊·维托里亚', training: training('锋线打磨', 'rainbow', .15, ['shooting', 'free_kicks', 'goalkeeping'], ['shooting'], { perfectBonus: .03, outfieldOnly: true }), command: command('稳住射手', 'gold', 'notLeading', 1.40, ['shooting']) },
  ai_19: { name: '洪明甫', training: training('防线领袖', 'gold', .25, ['defending', 'interception'], ['tackling', 'anticipation']), command: command('止住慌乱', 'rainbow', 'booked', 1.60, ['tackling', 'strength'], { keeperAttrs: ['oneOnOne'] }) },
  ai_20: { name: '维托尔·佩雷拉', training: training('两翼推进', 'rainbow', .35, ['sprint', 'explosive', 'fitness'], ['speed', 'acceleration']), command: command('边路提速', 'gold', 'notLeading', 1.40, ['speed', 'acceleration']) },
}

export function legendCoachForClub(id: string | null | undefined): LegendCoach | undefined {
  return id && Object.hasOwn(LEGEND_COACHES, id) ? LEGEND_COACHES[id] : undefined
}

export function legendCoachClubId(game: Pick<GameState, 'world'>): string | undefined {
  const clubId = game.world?.clubs.find((club) => club.id === 'player')?.squadKey
  return legendCoachForClub(clubId) ? clubId : undefined
}

export function legendCoachCeilingBonus(clubId: string | undefined): number {
  const skill = legendCoachForClub(clubId)?.training
  return !skill ? 0 : skill.tier === 'rainbow' ? 200 : 100
}

/** 和设施无关：只对选中的常规课程、且实际训练到的属性生效。 */
export function legendCoachTrainingSkill(session: Pick<TrainingSession, 'legendCoachClubId' | 'candidate'>, activityId: TrainingActivityId | undefined): TrainingSkill | undefined {
  if (!activityId) return undefined
  const skill = legendCoachForClub(session.legendCoachClubId)?.training
  if (!skill?.activities.includes(activityId)) return undefined
  if (skill.maxAge !== undefined && (session.candidate.age === undefined || session.candidate.age > skill.maxAge)) return undefined
  if (skill.outfieldOnly && session.candidate.positions.GK > 0) return undefined
  return skill
}

export const legendCoachShoutMultiplier = (tier: CoachTier): number => tier === 'rainbow' ? 1.25 : 1.15
