import { caCeilingOf, caOf } from '../ca.ts'
import { attrLimit, attrStorage, HIDDEN_ATTR_MAX, MAIN_FIELD_ATTRS, MAIN_GK_ATTRS } from '../scale.ts'
import { ALL_ATTRIBUTES, GK_ATTRIBUTES, type AttrKey, type Attributes } from '../types.ts'
import type { LegendTeamDef } from './legend-teams.ts'

export type TsubasaPlayerProfile = {
  /** 第 50 关奖励入队时的起始 CA（严格落在 220–270，大空翼 270，核心强力球员紧贴大空翼）。 */
  startCa: number
  /** 主属性个人成长上限（按原著人设塑形，对标真实 5 星球星，拒绝全满 1500）。 */
  mainCeilings: Partial<Record<AttrKey, number>>
  /** 隐藏属性相对权重（0.5–1.0），用于塑造起始与第 50 关 Boss 的鲜明人设。 */
  hiddenWeights: Partial<Record<AttrKey, number>>
}

/**
 * 《足球小将》16 名全明星的专属平衡画像：
 * - 大空翼取消 7×1500「全满」上限，改为 10 号组织核心 + 曲线射门画像（传球/盘带/射门顶尖，抢断/力量明确短板），起始 CA 270；
 * - 其余 15 人起始 CA 平衡至 220–268，核心王牌（日向/若林/岬太郎/三杉淳）紧贴大空翼（265–268）；
 * - 个人主属性上限对齐真实 5 星球星（外场 ceilCA 1342–1393、门将 1439–1456），全部保留鲜明长板与真实短板。
 */
export const TSUBASA_PROFILES: Readonly<Record<string, TsubasaPlayerProfile>> = {
  // === 王牌核心（265–270） ===
  'Tsubasa Ozora': {
    startCa: 270,
    mainCeilings: { passing: 1485, dribbling: 1480, shooting: 1445, acceleration: 1365, speed: 1335, tackling: 1185, strength: 1165 },
    hiddenWeights: { firstTouch: 1.0, vision: 1.0, composure: 0.96, agility: 0.94, decisions: 0.94, offBall: 0.91, anticipation: 0.86, teamwork: 0.86, endurance: 0.83, defPos: 0.64, heading: 0.62 },
  },
  'Kojiro Hyuga': {
    startCa: 268,
    mainCeilings: { shooting: 1490, strength: 1475, acceleration: 1425, speed: 1405, dribbling: 1335, passing: 1215, tackling: 1110 },
    hiddenWeights: { offBall: 0.97, composure: 0.95, heading: 0.94, endurance: 0.91, anticipation: 0.88, firstTouch: 0.82, agility: 0.80, decisions: 0.78, teamwork: 0.72, vision: 0.68, defPos: 0.56 },
  },
  'Genzo Wakabayashi': {
    startCa: 246,
    mainCeilings: { reflexes: 1485, oneOnOne: 1470, handling: 1465, composure: 1450, rushing: 1320, passing: 1210 },
    hiddenWeights: { anticipation: 0.98, defPos: 0.96, decisions: 0.95, agility: 0.92, teamwork: 0.86, strength: 0.85, endurance: 0.84, firstTouch: 0.78, vision: 0.76, heading: 0.68, speed: 0.70, acceleration: 0.74, tackling: 0.64, dribbling: 0.58, offBall: 0.56, shooting: 0.50 },
  },
  'Taro Misaki': {
    startCa: 266,
    mainCeilings: { passing: 1485, dribbling: 1465, acceleration: 1390, shooting: 1360, speed: 1350, tackling: 1195, strength: 1165 },
    hiddenWeights: { firstTouch: 0.98, vision: 0.97, teamwork: 0.97, offBall: 0.95, decisions: 0.93, agility: 0.92, composure: 0.90, anticipation: 0.88, endurance: 0.84, defPos: 0.66, heading: 0.60 },
  },
  'Jun Misugi': {
    startCa: 265,
    mainCeilings: { passing: 1475, dribbling: 1465, shooting: 1370, acceleration: 1350, tackling: 1335, speed: 1325, strength: 1130 },
    // 球场贵公子：球商、传控、防守站位全面大师，体能耐力与对抗力量为原著短板
    hiddenWeights: { vision: 1.0, decisions: 1.0, anticipation: 0.97, firstTouch: 0.97, composure: 0.96, defPos: 0.94, agility: 0.91, offBall: 0.89, teamwork: 0.88, heading: 0.68, endurance: 0.56 },
  },

  // === 主力悍将（248–258） ===
  'Shingo Aoi': {
    startCa: 258,
    mainCeilings: { dribbling: 1475, acceleration: 1465, speed: 1450, shooting: 1345, passing: 1335, tackling: 1190, strength: 1135 },
    hiddenWeights: { agility: 0.98, endurance: 0.97, offBall: 0.93, teamwork: 0.91, firstTouch: 0.89, anticipation: 0.84, composure: 0.80, decisions: 0.79, vision: 0.78, defPos: 0.68, heading: 0.56 },
  },
  'Hikaru Matsuyama': {
    startCa: 256,
    mainCeilings: { tackling: 1445, passing: 1435, strength: 1325, speed: 1320, acceleration: 1310, shooting: 1275, dribbling: 1260 },
    hiddenWeights: { endurance: 0.98, teamwork: 0.98, composure: 0.93, defPos: 0.92, anticipation: 0.90, decisions: 0.89, vision: 0.85, firstTouch: 0.81, offBall: 0.78, agility: 0.76, heading: 0.74 },
  },
  'Ken Wakashimazu': {
    startCa: 236,
    mainCeilings: { reflexes: 1465, oneOnOne: 1445, rushing: 1410, composure: 1370, handling: 1345, passing: 1175 },
    hiddenWeights: { agility: 0.98, anticipation: 0.92, acceleration: 0.88, decisions: 0.85, defPos: 0.84, endurance: 0.84, strength: 0.82, teamwork: 0.80, speed: 0.78, firstTouch: 0.72, vision: 0.68, heading: 0.70, tackling: 0.66, dribbling: 0.60, offBall: 0.58, shooting: 0.54 },
  },
  'Shun Nitta': {
    startCa: 250,
    mainCeilings: { speed: 1480, acceleration: 1475, shooting: 1415, dribbling: 1355, passing: 1205, strength: 1195, tackling: 1110 },
    hiddenWeights: { offBall: 0.96, agility: 0.92, anticipation: 0.89, endurance: 0.85, composure: 0.81, firstTouch: 0.79, decisions: 0.76, teamwork: 0.76, heading: 0.70, vision: 0.66, defPos: 0.58 },
  },
  'Hiroshi Jito': {
    startCa: 248,
    mainCeilings: { strength: 1490, tackling: 1465, speed: 1265, passing: 1245, acceleration: 1240, shooting: 1175, dribbling: 1150 },
    hiddenWeights: { heading: 0.98, defPos: 0.94, anticipation: 0.86, endurance: 0.85, teamwork: 0.82, composure: 0.78, decisions: 0.76, offBall: 0.66, firstTouch: 0.64, agility: 0.60, vision: 0.62 },
  },

  // === 黄金拼图（232–242） ===
  'Makoto Soda': {
    startCa: 242,
    mainCeilings: { speed: 1445, acceleration: 1435, tackling: 1405, passing: 1355, dribbling: 1300, strength: 1200, shooting: 1200 },
    hiddenWeights: { defPos: 0.90, anticipation: 0.88, endurance: 0.88, agility: 0.86, offBall: 0.82, teamwork: 0.80, firstTouch: 0.78, decisions: 0.76, vision: 0.74, composure: 0.72, heading: 0.68 },
  },
  'Ryo Ishizaki': {
    startCa: 236,
    mainCeilings: { tackling: 1430, strength: 1420, speed: 1325, acceleration: 1315, passing: 1200, dribbling: 1165, shooting: 1125 },
    hiddenWeights: { endurance: 0.98, teamwork: 0.96, defPos: 0.90, heading: 0.86, anticipation: 0.84, composure: 0.76, decisions: 0.74, agility: 0.72, offBall: 0.68, firstTouch: 0.64, vision: 0.62 },
  },
  'Teppei Kisugi': {
    startCa: 232,
    mainCeilings: { shooting: 1425, acceleration: 1405, speed: 1385, dribbling: 1325, passing: 1220, strength: 1205, tackling: 1105 },
    hiddenWeights: { offBall: 0.93, anticipation: 0.90, composure: 0.84, agility: 0.84, firstTouch: 0.80, decisions: 0.78, endurance: 0.78, teamwork: 0.78, heading: 0.74, vision: 0.68, defPos: 0.56 },
  },

  // === 轮换角色（220–228） ===
  'Takeshi Sawada': {
    startCa: 228,
    mainCeilings: { passing: 1425, dribbling: 1375, acceleration: 1335, speed: 1305, tackling: 1245, shooting: 1210, strength: 1155 },
    hiddenWeights: { teamwork: 0.95, vision: 0.92, firstTouch: 0.90, decisions: 0.89, composure: 0.85, offBall: 0.84, agility: 0.84, anticipation: 0.82, endurance: 0.80, defPos: 0.70, heading: 0.58 },
  },
  'Mamoru Izawa': {
    startCa: 225,
    mainCeilings: { tackling: 1415, strength: 1390, passing: 1355, speed: 1275, acceleration: 1260, dribbling: 1225, shooting: 1185 },
    hiddenWeights: { heading: 0.95, defPos: 0.90, anticipation: 0.88, teamwork: 0.88, decisions: 0.86, endurance: 0.84, composure: 0.82, vision: 0.80, firstTouch: 0.76, offBall: 0.74, agility: 0.70 },
  },
  'Hajime Taki': {
    startCa: 220,
    mainCeilings: { speed: 1435, acceleration: 1420, passing: 1395, dribbling: 1355, shooting: 1190, strength: 1150, tackling: 1130 },
    hiddenWeights: { agility: 0.91, offBall: 0.89, endurance: 0.86, firstTouch: 0.82, teamwork: 0.82, vision: 0.78, anticipation: 0.76, decisions: 0.75, composure: 0.74, defPos: 0.62, heading: 0.58 },
  },
}

const GK_ATTR_SET = new Set<string>(GK_ATTRIBUTES)

export function tsubasaProfileFor(enName?: string): TsubasaPlayerProfile | undefined {
  return enName && Object.hasOwn(TSUBASA_PROFILES, enName) ? TSUBASA_PROFILES[enName] : undefined
}

/** 由角色画像构建主属性上限 + 隐藏属性上限（与真实球星一致，无全满 1500）。 */
export function buildTsubasaCeilings(enName: string | undefined, isGk: boolean): Attributes | undefined {
  const profile = tsubasaProfileFor(enName)
  if (!profile) return undefined
  const mainKeys = new Set<AttrKey>(isGk ? MAIN_GK_ATTRS : MAIN_FIELD_ATTRS)
  const ceilings = {} as Attributes
  for (const key of ALL_ATTRIBUTES) {
    if (!isGk && GK_ATTR_SET.has(key)) {
      ceilings[key] = 0
      continue
    }
    if (mainKeys.has(key)) {
      const cap = attrLimit(key, isGk)
      const val = profile.mainCeilings[key] ?? 1250
      ceilings[key] = Math.round(Math.min(cap, Math.max(900, val)) * 10) / 10
    } else {
      ceilings[key] = HIDDEN_ATTR_MAX
    }
  }
  return ceilings
}

/**
 * 按角色画像将 18/22 项属性精确展开到指定 CA：
 * - 主属性依据个人 `mainCeilings` 相对强弱自然拉出层次（强项突出、短板清晰，避免平齐或畸形低值）；
 * - 隐藏属性依据 `hiddenWeights` 呈现原著人设差异（如三杉淳高球商低耐力、大空翼高视野高停球）。
 */
export function buildTsubasaAttrsAtCa(enName: string | undefined, isGk: boolean, targetCa: number): Attributes | undefined {
  const profile = tsubasaProfileFor(enName)
  if (!profile || !(targetCa > 0)) return undefined
  const mainKeys = isGk ? MAIN_GK_ATTRS : MAIN_FIELD_ATTRS
  const mainSet = new Set<AttrKey>(mainKeys)
  const mainVals = mainKeys.map((key) => profile.mainCeilings[key] ?? 1250)
  const mainMean = mainVals.reduce((sum, v) => sum + v, 0) / mainVals.length
  const hiddenKeys = ALL_ATTRIBUTES.filter((key) => !mainSet.has(key) && (isGk || !GK_ATTR_SET.has(key)))
  const hiddenVals = hiddenKeys.map((key) => profile.hiddenWeights[key] ?? 0.75)
  const hiddenMean = hiddenVals.reduce((sum, v) => sum + v, 0) / hiddenVals.length

  const baseRatings = {} as Record<AttrKey, number>
  for (const key of ALL_ATTRIBUTES) {
    if (!isGk && GK_ATTR_SET.has(key)) {
      baseRatings[key] = 0
      continue
    }
    if (mainSet.has(key)) {
      const rel = ((profile.mainCeilings[key] ?? mainMean) - mainMean) / mainMean
      // 主属性相对偏离放大 1.75 倍，保证在 220–270 CA 起跑线上长短板肉眼清晰且贴近真实 5 星球星分布
      baseRatings[key] = Math.max(25, Math.min(95, 50 * (1 + rel * 1.75)))
    } else {
      const rel = ((profile.hiddenWeights[key] ?? hiddenMean) - hiddenMean) / hiddenMean
      baseRatings[key] = Math.max(25, Math.min(95, 50 * (1 + rel * 0.95)))
    }
  }

  const buildAt = (scale: number): Attributes => {
    const attrs = {} as Attributes
    for (const key of ALL_ATTRIBUTES) {
      if (!isGk && GK_ATTR_SET.has(key)) {
        attrs[key] = 0
        continue
      }
      const cap = attrLimit(key, isGk)
      attrs[key] = Math.round(Math.min(cap, Math.max(0, attrStorage(key, baseRatings[key] * scale, isGk))) * 10) / 10
    }
    return attrs
  }
  let lo = 0.05
  let hi = 3.5
  for (let step = 0; step < 40; step++) {
    const mid = (lo + hi) / 2
    if (caOf(buildAt(mid), isGk) < targetCa) lo = mid
    else hi = mid
  }
  const lowAttrs = buildAt(lo)
  const highAttrs = buildAt(hi)
  const out = Math.abs(caOf(highAttrs, isGk) - targetCa) < Math.abs(caOf(lowAttrs, isGk) - targetCa) ? highAttrs : lowAttrs
  // 主属性按 0.5 / 0.1 微调消除隐藏属性 0.1 取整造成的台阶误差，使起始 CA 精确落在目标值（且下界不低于 220、上界不高于 270）
  for (const delta of [1, 0.2]) {
    for (let iter = 0; iter < 40; iter++) {
      const cur = caOf(out, isGk)
      const diff = targetCa - cur
      if (Math.abs(diff) <= 0.01 && cur >= 220 - 1e-9 && cur <= 270 + 1e-9) break
      let improved = false
      for (const key of mainKeys) {
        const cap = attrLimit(key, isGk)
        const dir = diff >= 0 ? 1 : -1
        const next = Math.round(Math.min(cap, Math.max(0, out[key] + dir * delta)) * 10) / 10
        const prev = out[key]
        out[key] = next
        const nextCa = caOf(out, isGk)
        const keepsBounds = (targetCa === 220 ? nextCa >= 220 : true) && (targetCa === 270 ? nextCa <= 270 : true)
        const prevBounds = (targetCa === 220 ? cur >= 220 : true) && (targetCa === 270 ? cur <= 270 : true)
        if ((keepsBounds && !prevBounds) || (keepsBounds === prevBounds && Math.abs(targetCa - nextCa) < Math.abs(diff))) {
          improved = true
          break
        }
        out[key] = prev
      }
      if (!improved) break
    }
  }
  return out
}

/** 第 50 关全明星入队时的重设起始属性（精确对齐 220–270 起始 CA 曲线）。 */
export function buildTsubasaStartingAttrs(enName: string | undefined, isGk: boolean): Attributes | undefined {
  const profile = tsubasaProfileFor(enName)
  return profile ? buildTsubasaAttrsAtCa(enName, isGk, profile.startCa) : undefined
}

/**
 * 巅峰之路的固定特别 Boss。与 81–100 的世界杯国家队一样是静态数据，
 * 不参与生成器抽签；当前 CA 仍由关卡曲线决定（第 50 关 = 780）。
 *
 * 《足球小将》全明星是架空阵容，不对应真实赛季；球员姓名/俱乐部名仅用于原型玩法测试。
 */
export const CAPTAIN_TSUBASA_ALL_STARS: LegendTeamDef = {
  id: 'captain-tsubasa-all-stars',
  club: '足球小将',
  clubEn: 'Captain Tsubasa All-Stars',
  season: '全明星',
  coach: '全明星联队',
  tier: 'S+',
  formationId: '4-3-3',
  tactics: { attack: 'wing', passing: 'short', tempo: 'fast', line: 'high', press: 'high' },
  color: '#1d4ed8',
  accent: '#facc15',
  note: '《足球小将》全明星：大空翼、日向小次郎、若林源三、岬太郎、三杉淳……当前能力压到第 50 关的 780 CA，每名球员拥有贴合原著的 5 星级属性上限与唯一必杀技。',
  players: [
    ['若林源三', 'Genzo Wakabayashi', '日本', 'GK', 'gk_wall', 90, 'R'],
    ['早田诚', 'Makoto Soda', '日本', 'W', 'fb_attacking', 83, 'L'],
    ['次藤洋', 'Hiroshi Jito', '日本', 'CB', 'cb_stopper', 85, 'R'],
    ['石崎了', 'Ryo Ishizaki', '日本', 'CB', 'cb_stopper', 82, 'R'],
    ['松山光', 'Hikaru Matsuyama', '日本', 'W', 'fb_playmaker', 87, 'R'],
    ['三杉淳', 'Jun Misugi', '日本', 'CM', 'cm_mezzala', 90, 'R'],
    ['大空翼', 'Tsubasa Ozora', '日本', 'CM', 'cm_playmaker', 91, 'R'],
    ['岬太郎', 'Taro Misaki', '日本', 'CM', 'cm_creator', 90, 'R'],
    ['葵新伍', 'Shingo Aoi', '日本', 'W', 'w_dribbler', 87, 'L'],
    ['日向小次郎', 'Kojiro Hyuga', '日本', 'ST', 'st_finisher', 91, 'R'],
    ['新田瞬', 'Shun Nitta', '日本', 'W', 'w_finisher', 85, 'R'],
    ['若岛津健', 'Ken Wakashimazu', '日本', 'GK', 'gk_shotstopper', 86, 'R'],
    ['泽田武', 'Takeshi Sawada', '日本', 'CM', 'cm_engine', 81, 'R'],
    ['井泽守', 'Mamoru Izawa', '日本', 'CM', 'cm_destroyer', 81, 'R'],
    ['来生哲兵', 'Teppei Kisugi', '日本', 'ST', 'st_poacher', 82, 'R'],
    ['泷一', 'Hajime Taki', '日本', 'W', 'w_crosser', 80, 'R'],
  ],
}

/** 关卡号 → 固定特别 Boss。 */
export const PEAK_BOSS_TEAMS: Record<number, LegendTeamDef> = {
  50: CAPTAIN_TSUBASA_ALL_STARS,
}

/** 每名角色的球星潜力上限（由重设后的主属性上限精确推导，对标真实 5 星球星，无全满 1500）。 */
export const PEAK_BOSS_POTENTIAL: Record<string, number> = Object.fromEntries(
  CAPTAIN_TSUBASA_ALL_STARS.players.map((tuple) => {
    const [, enName, , pos] = tuple
    const isGk = pos === 'GK'
    const ceilings = buildTsubasaCeilings(enName, isGk)!
    return [enName, Math.round(caCeilingOf(ceilings, isGk) * 10) / 10]
  }),
)
