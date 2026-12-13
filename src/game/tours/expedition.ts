import { caOf, costAttrs } from '../ca.ts'
import { attrLimit } from '../scale.ts'
import { createRandomPlayer } from '../data/random-players.ts'
import { basicSkillsFor, SKILLS } from '../data/skills.ts'
import {
  DETAILED_TO_POSITION,
  detailedPositionValue,
  isDetailedPosition,
  mainDetailedPosition,
  readDetailedPositions,
  syncCoarseFromDetailed,
} from '../detailed-positions.ts'
import { canChooseStyleImprint, isStyleImprintId, styleImprintRoute, STYLE_IMPRINT_GOLD_XP } from '../style-imprint.ts'
import { derivedRng, splitSeed } from '../rng.ts'
import { autoFillLineup } from '../squad.ts'
import { STYLES_REV3, legacyTacticsFromInstructions, type StyleId } from '../pes/tactics.ts'
import type { AITeam, AttrKey, DetailedPosition, Player } from '../types.ts'
import { requireTour, type Expedition, type Keepsake, type Station, type TourAction } from './model.ts'

export const stationNames = { academy: '青训学院', market: '转会港', studio: '战术室' }
export const stations: Station[] = ['academy', 'market', 'studio']
export const volumes = ['A · 破城', 'B · 穿越高压', 'C · 逆风航线']
export const chapterNames = ['海港起步', '风雪客场', '王城决战']
export const medals = ['未授勋', '青铜 · 初出茅庐', '白银 · 远征名帅', '黄金 · 王朝奠基人']
export const recruitNames = ['成名老将', '潜力新星', '多面手']
export const growthRates = [15, 50, 35]
export const manuals = [
  ['两翼齐飞', '边路球员本场传球评分 +4%'],
  ['闪电出击', '前锋本场加速评分 +5%'],
  ['前点伏兵', '中锋本场头球评分 +6%'],
  ['保护禁区', '中卫本场抢断评分 +5%'],
  ['以逸待劳', '60 分钟后替补上场至少 10 分钟，赛后多恢复 10 体能'],
  ['门线支柱', '门将本场反应评分 +4%'],
  ['半场调整', '外场首发赛后多恢复 5 体能'],
  ['轮换有道', '相比上场轮换至少 4 名首发，全队赛后多恢复 8 体能'],
  ['后发制人', '替补前锋本场无球评分 +5%'],
] as const

export function expeditionGrade(scores: number[]) {
  return [...scores, 0, 0, 0].slice(0, 3).sort((a, b) => a - b)[1]
}
export function chapter(run: Expedition) {
  return Math.min(2, Math.floor(run.matches / 3))
}
export function eliteStation(run: Expedition) {
  return stations[(chapter(run) + 4 - run.volume) % 3]
}
export function playerCa(p: Player) {
  return caOf(p.attrs, p.positions.GK > 0)
}

const focuses: Record<string, AttrKey[][]> = {
  GK: [
    ['reflexes', 'handling', 'oneOnOne'],
    ['passing', 'rushing', 'composure'],
  ],
  CB: [
    ['tackling', 'heading', 'strength'],
    ['acceleration', 'speed', 'defPos'],
  ],
  CM: [
    ['passing', 'vision', 'firstTouch'],
    ['tackling', 'anticipation', 'teamwork'],
  ],
  W: [
    ['speed', 'dribbling', 'acceleration'],
    ['passing', 'offBall', 'endurance'],
  ],
  ST: [
    ['shooting', 'offBall', 'composure'],
    ['strength', 'passing', 'firstTouch'],
  ],
}

const focusNames: Record<string, string[]> = {
  GK: ['门线反应', '后场出球'],
  CB: ['防空拦截', '追身补位'],
  CM: ['组织推进', '覆盖扫荡'],
  W: ['持球突破', '传中接应'],
  ST: ['门前终结', '背身支点'],
}
export function trainingFocus(p: Player) {
  const pos = mainDetailedPosition(p) ?? 'CMF'
  const role =
    pos === 'GK'
      ? 'GK'
      : ['LB', 'CB', 'RB'].includes(pos)
        ? 'CB'
        : ['LWF', 'RWF', 'LMF', 'RMF'].includes(pos)
          ? 'W'
          : ['CF', 'SS'].includes(pos)
            ? 'ST'
            : 'CM'
  return { names: focusNames[role], keys: focuses[role] }
}

// Invert the actual squared CA curve, weighting a few attributes without exceeding their limits.
export function develop(p: Player, target: number, focus?: number) {
  const gk = p.positions.GK > 0,
    keys = costAttrs(gk)
  const emphasis = focus === undefined ? [] : trainingFocus(p).keys[focus]
  const origin = { ...p.attrs }
  const raising = playerCa(p) < target
  const weighted = keys.map((key) => ({ key, cap: attrLimit(key, gk), weight: emphasis.includes(key) ? 5 : 1 }))
  let lo = 0,
    hi = 1
  for (let step = 0; step < 21; step++) {
    const scale = (lo + hi) / 2
    for (const { key, cap, weight } of weighted) {
      p.attrs[key] = raising ? Math.min(cap, origin[key] + cap * scale * weight) : origin[key] * scale
    }
    if (playerCa(p) < target) lo = scale
    else hi = scale
  }
  for (const key of keys) p.attrs[key] = Math.round(p.attrs[key] * 10000) / 10000
}

const shape: DetailedPosition[] = [
  'GK',
  'RB',
  'CB',
  'CB',
  'LB',
  'DMF',
  'RWF',
  'CMF',
  'CF',
  'AMF',
  'LWF',
  'GK',
  'CB',
  'LB',
  'CMF',
  'CMF',
  'LWF',
  'CF',
]
export function tourPlayer(
  seed: number,
  pos: DetailedPosition,
  number: number,
  target: number,
  usedNames?: Set<string>,
) {
  const p = createRandomPlayer({
    seed,
    position: DETAILED_TO_POSITION[pos],
    detailedPosition: pos,
    tier: 3,
    idPrefix: 'tour',
    usedNames,
  })
  p.number = number
  p.skills = []
  p.skillTiers = {}
  delete p.signatureSkill
  delete p.styleImprint
  p.detailedPositions = { ...readDetailedPositions(p), [pos]: 96 }
  p.positions = syncCoarseFromDetailed(p.positions, p.detailedPositions)
  p.pa = 1500
  develop(p, target)
  p.baseAttrs = { ...p.attrs }
  return p
}

export function buildSquad(seed: number, id: string, name: string, target: number, style: StyleId = 'control'): AITeam {
  const used = new Set<string>()
  const players = shape.map((pos, i) => {
    const p = tourPlayer(splitSeed(seed, 'squad-' + i), pos, i + 1, target, used)
    const detail = p.detailedPositions!
    if (i === 8) detail.SS = 75
    if (i === 13) {
      detail.RB = 93
      detail.CB = 85
    }
    if (i === 15) detail.DMF = 90
    if (i === 16) {
      detail.RWF = 94
      detail.CF = 85
    }
    if (i === 6) detail.RMF = 91
    if (i === 10) detail.LMF = 91
    p.positions = syncCoarseFromDetailed(p.positions, detail)
    return p
  })
  const inst = STYLES_REV3[style].instructions
  const tactics = legacyTacticsFromInstructions(inst)
  const lineup = autoFillLineup(players, '4-3-3', tactics)
  lineup.tacticalStyle = style
  lineup.tacticalInstructions = structuredClone(inst)
  lineup.autoShout = true
  return {
    id,
    name,
    players,
    lineup,
    tactics,
    short: name.slice(0, 2),
    formationId: lineup.formationId,
    style: STYLES_REV3[style].name,
    strength: 3,
    color: id === 'player' ? '#26b995' : '#bb5241',
    accent: '#ffd47c',
    starPlayerIds: [],
    playerNames: [],
  }
}

export function newExpedition(season: number, volume: number, freeSeed?: number): Expedition {
  const seed = freeSeed ?? splitSeed(season, 'dynasty:' + volume)
  const team = buildSquad(seed, 'player', '无名远征队', 850)
  // Shape each draft around a different strength without changing its CA budget.
  const signatures: Record<number, AttrKey[]>[] = [
    { 9: ['offBall', 'heading', 'shooting'], 18: ['strength', 'firstTouch'] },
    { 6: ['passing', 'firstTouch'], 8: ['vision', 'passing'], 10: ['dribbling', 'firstTouch'] },
    { 7: ['speed', 'acceleration'], 9: ['strength', 'heading'], 11: ['speed', 'dribbling'] },
  ]
  for (const p of team.players) {
    const number = p.number!
    const strengths = signatures[volume][number] ?? trainingFocus(p).keys[number > 11 ? 1 : 0]
    for (const k of strengths) p.attrs[k] = Math.min(attrLimit(k, p.positions.GK > 0), p.attrs[k] * 1.18)
    develop(p, 850)
    p.baseAttrs = { ...p.attrs }
  }
  team.lineup = autoFillLineup(team.players, team.formationId, team.tactics)
  team.lineup.tacticalStyle = 'control'
  team.lineup.tacticalInstructions = structuredClone(STYLES_REV3.control.instructions)
  team.lineup.autoShout = true
  return {
    season,
    volume,
    seed,
    team,
    stage: 'prepare',
    matches: 0,
    cleared: 0,
    coins: 4,
    resolve: 3,
    manuals: [],
    equipped: [],
    investment: {},
    growth: {},
    diary: [],
    fitness: {},
    history: [],
    goals: {},
    assists: {},
  }
}

const bosses = [
  ['港湾铁卫', '北境风暴', '王朝卫冕者'],
  ['高原猎手', '烈日先锋', '钢铁之师'],
  ['海风骑士', '长空联队', '逆风王者'],
]
const routeOpponents = [
  ['疾行反击队', '海港高塔', '铁壁联队'],
  ['中路绞杀者', '极地双锋', '雪原先锋'],
  ['王城近卫', '王城铁闸', '风翼竞技'],
]
const styles: StyleId[][] = [
  ['directCounter', 'longBall', 'parkBus'],
  ['highPress', 'fluidCounter', 'highPress'],
  ['highPress', 'catenaccio', 'wingPlay'],
]
export function expeditionOpponent(run: Expedition, station = run.station) {
  const c = chapter(run),
    match = run.matches % 3,
    index = stations.indexOf(station ?? 'academy')
  const boss = match === 2,
    elite = match === 1 && station === eliteStation(run)
  const tier = (c + run.volume) % 3
  const name = boss
    ? bosses[run.volume][c]
    : match === 1
      ? routeOpponents[tier][index]
      : ['海港青年', '北境飞翼', '王城先锋'][tier]
  const target =
    [
      [800, 845, 925],
      [945, 990, 1070],
      [1090, 1140, 1250],
    ][c][match] + (elite ? 50 : 0)
  const bossStyles: StyleId[] = ['parkBus', 'highPress', 'control']
  const style: StyleId = boss
    ? bossStyles[tier]
    : match === 1
      ? styles[tier][index]
      : (['fluidCounter', 'wingPlay', 'highPress'] as const)[tier]
  return { name, target, style, boss, elite }
}
export function recruitOptions(run: Expedition, position: DetailedPosition) {
  const base = 850 + run.matches * 35
  return [190, 50, 100].map((bonus, i) => {
    const seed = splitSeed(run.seed, `port:${run.matches}:${position}:${i}`)
    const p = tourPlayer(
      seed,
      position,
      19 + Object.keys(run.growth).length,
      base + bonus,
      new Set(run.team.players.map((p) => p.name)),
    )
    p.age = [32, 18, 25][i]
    if (!i) p.skills = [basicSkillsFor(p)[0]]
    if (i === 2 && position !== 'GK') {
      const cover: DetailedPosition[] =
        position === 'CB' || position === 'LB' || position === 'RB' ? ['LB', 'CB', 'RB'] : ['CMF', 'AMF', 'SS']
      for (const role of cover) p.detailedPositions![role] = Math.max(85, p.detailedPositions![role] ?? 0)
      p.positions = syncCoarseFromDetailed(p.positions, p.detailedPositions)
    }
    return p
  })
}
export function skillOptions(run: Expedition, p: Player) {
  const pool = basicSkillsFor(p).filter((id) => !p.skills.includes(id))
  const n = derivedRng(run.seed, 'studio', run.matches, p.id).int(pool.length)
  return [...pool.slice(n), ...pool.slice(0, n)].slice(0, 3)
}
export function manualOptions(run: Expedition) {
  return [0, 3, 6].map((first) => {
    const choices = [first, first + 1, first + 2].filter((id) => !run.manuals.includes(id))
    return choices[derivedRng(run.seed, 'manual', first, run.matches).int(choices.length)]
  })
}

function members(run: Expedition, a: TourAction, limit = 1) {
  const ids = a.players
  requireTour(
    Array.isArray(ids) && ids.length > 0 && ids.length <= limit && new Set(ids).size === ids.length,
    '请选择不同的本队球员',
  )
  return ids.map((id) => {
    const p = run.team.players.find((p) => p.id === id)
    requireTour(p, '未找到远征球员')
    return p
  })
}

export function keepsake(run: Expedition, a: TourAction, free: boolean): Keepsake {
  requireTour(run.stage === 'ended' && run.matches > 0 && !run.remembered, '每次远征只能收藏一名球员')
  const p = members(run, a)[0]
  run.remembered = p.id
  return {
    season: run.season,
    volume: run.volume,
    free,
    name: p.name,
    number: p.number,
    matches: run.matches,
    cleared: run.cleared,
    initial: Math.round(caOf(p.baseAttrs ?? p.attrs, p.positions.GK > 0)),
    final: Math.round(playerCa(p)),
    goals: run.goals[p.id] ?? 0,
    assists: run.assists?.[p.id] ?? 0,
    route: run.diary.filter((line) => line.includes(p.name)),
  }
}

export function train(run: Expedition, p: Player, amount: number, focus?: number) {
  const used = run.investment[p.id] ?? 0
  const gain = Math.min(amount, 300 - used, 1500 - Math.round(playerCa(p)))
  requireTour(gain > 0, '该球员已达到本局培养上限')
  develop(p, Math.round(playerCa(p)) + gain, focus)
  run.investment[p.id] = used + gain
  return `${p.name} +${gain}`
}

export const costs = { focus: 2, group: 3, convert: 1, recruit: 4, skill: 2, imprint: 2, basic: 0 }
export function chooseService(run: Expedition, a: TourAction) {
  requireTour(run.stage === 'prepare' || run.stage === 'route')
  const kind = a.service
  requireTour(typeof kind === 'string' && Object.hasOwn(costs, kind))
  const station: Station = kind === 'recruit' ? 'market' : kind === 'imprint' || kind === 'skill' ? 'studio' : 'academy'
  const path = a.station ?? station
  requireTour(stations.includes(path) && (kind === 'basic' || station === path))
  requireTour(run.coins >= costs[kind], '远征币不足')
  let note = ''
  if (kind === 'recruit') {
    requireTour(isDetailedPosition(a.position) && [0, 1, 2].includes(a.choice!))
    const p = recruitOptions(run, a.position)[a.choice!]
    const list = run.team.players
    if (list.length >= 22) {
      const index = list.findIndex((item) => item.id === a.replace)
      requireTour(index >= 0, '满员时请选择离队球员')
      const remaining = list.filter((_, i) => i !== index)
      requireTour(
        remaining.filter((x) => x.positions.GK).length + Number(p.positions.GK > 0) >= 2 &&
          remaining.filter((x) => !x.positions.GK).length + Number(!p.positions.GK) >= 10,
        '需要保留两名门将及足够的外场球员',
      )
      p.number = list[index].number
      list.splice(index, 1)
    }
    list.push(p)
    run.growth[p.id] = growthRates[a.choice!]
    note = `签入 ${p.name} · ${Math.round(playerCa(p))} CA`
  } else if (kind === 'basic' && !a.players?.length) {
    requireTour(
      run.team.players.every((p) => (run.investment[p.id] ?? 0) >= 300 || Math.round(playerCa(p)) >= 1500),
      '请指定基础训练对象',
    )
    note = '保留经费'
  } else {
    const people = members(run, a, kind === 'group' ? 4 : 1)
    const p = people[0]
    if (kind === 'focus') requireTour(a.choice === undefined || a.choice === 0 || a.choice === 1)
    if (kind === 'skill') {
      const skill = a.skill
      requireTour(skill && skillOptions(run, p).includes(skill), '请选择可用技能')
      if (p.skills.length === 2) {
        requireTour(a.choice === 0 || a.choice === 1, '请选择要替换的技能')
        p.skills.splice(a.choice, 1)
      }
      p.skills.push(skill)
      note = `${p.name} · ${SKILLS[skill].name}`
    } else if (kind === 'imprint') {
      const id = a.imprint
      requireTour(
        isStyleImprintId(id) && canChooseStyleImprint(p, id) && p.styleImprint?.id !== id,
        '烙印需要对应位置熟练度达到 85，且不能重复选择',
      )
      p.styleImprint = { id, xp: STYLE_IMPRINT_GOLD_XP }
      note = `${p.name} · ${styleImprintRoute(id).name}`
    } else if (kind === 'convert') {
      const pos = a.position
      requireTour(isDetailedPosition(pos) && pos !== 'GK' && !p.positions.GK, '门将不可转型')
      const value = detailedPositionValue(p, pos)
      requireTour(
        value >= 65 && value < 100 && value < Math.max(...Object.values(readDetailedPositions(p))),
        '请选择熟练度至少 65 的副位置',
      )
      p.detailedPositions![pos] = Math.min(100, value + 10)
      p.positions = syncCoarseFromDetailed(p.positions, p.detailedPositions)
      note = train(run, p, 60) + ` · ${pos} ${value} → ${p.detailedPositions![pos]}`
    } else {
      note = people
        .map((x) =>
          train(
            run,
            x,
            kind === 'focus' ? 120 : kind === 'group' ? 50 : 20,
            kind === 'focus' ? (a.choice === 1 ? 1 : 0) : undefined,
          ),
        )
        .join('、')
    }
  }
  run.coins -= costs[kind]
  run.diary.push(`${stationNames[path]} · ${note} · −${costs[kind]} 币`)
  if (run.stage === 'route') run.station = path
  run.stage = 'ready'
}

export function chooseManual(run: Expedition, a: TourAction) {
  requireTour(run.stage === 'manual' && manualOptions(run).includes(a.choice!))
  run.manuals.push(a.choice!)
  if (run.equipped.length < 2) run.equipped.push(a.choice!)
  run.diary.push('获得手册 · ' + manuals[a.choice!][0])
  run.stage = 'route'
}

export function camp(run: Expedition, a: TourAction) {
  requireTour(run.stage === 'camp')
  let note = ''
  if (a.choice === 0) {
    for (const p of run.team.players) p.condition = Math.min(100, (p.condition ?? 100) + 25)
    const injured = run.team.players.find((p) => run.fitness[p.id]?.injured)
    if (injured) run.fitness[injured.id].injured = 0
    note = '休养 · 全队恢复 25' + (injured ? ' · ' + injured.name + ' 复出' : '')
  } else if (a.choice === 1) {
    if (run.resolve < 3 && chapter(run) !== 2) {
      run.resolve++
      note = '鼓舞 · 韧性 +1'
    } else {
      const people = members(run, a, 3)
      for (const p of people) p.condition = Math.min(100, (p.condition ?? 100) + 35)
      note = '针对演练 · ' + people.map((p) => p.name).join('、')
    }
  } else {
    requireTour(a.choice === 2 && run.coins >= 2, '战前加练需要 2 币')
    note =
      '战前加练 · ' +
      members(run, a, 2)
        .map((p) => train(run, p, 40))
        .join('、')
    run.coins -= 2
  }
  run.diary.push(note)
  run.stage = 'ready'
}

export function expeditionResult(run: Expedition, result: 'win' | 'loss' | 'draw') {
  const { boss, elite } = expeditionOpponent(run)
  run.matches++
  if (boss && result === 'win') run.cleared++
  if (!boss) run.resolve = Math.max(0, run.resolve - (result === 'win' ? 0 : result === 'draw' ? 1 : 2))
  if (!run.resolve || (boss && result !== 'win') || run.cleared === 3) {
    run.stage = 'ended'
    run.reason = !run.resolve ? '韧性耗尽' : run.cleared === 3 ? '三章通关 · 远征冠军' : '止步章主战'
    return
  }
  const coins = result === 'win' ? (elite ? 4 : 2) : result === 'draw' ? 1 : 0
  run.coins += coins
  for (const p of run.team.players) {
    develop(p, Math.min(1500, Math.round(playerCa(p)) + (run.growth[p.id] ?? 35)))
    if (boss) p.condition = Math.min(100, (p.condition ?? 100) + 25)
  }
  run.diary.push(`第 ${run.matches} 场 · +${coins} 币 · 全员成长${boss ? ' · 过章恢复 25' : ''}`)
  run.stage = boss ? 'prepare' : run.matches % 3 === 1 ? 'manual' : 'camp'
  run.station = undefined
}
