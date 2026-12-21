import { FORMATIONS } from '../data/formations.ts'
import type { LegendPlayerTuple, LegendTeamDef } from '../data/legend-teams.ts'
import { buildHistoricTeam } from '../legend.ts'
import { playerAppearanceId } from '../appearance.ts'
import { styleByRevision, legacyTacticsFromInstructions, cloneInstructions, type StyleId } from '../pes/tactics.ts'
import type { AITeam, ElevenFormationId, Position, StyleId as PlayerStyle } from '../types.ts'
import { BENCH_SIZE } from '../squad.ts'
import { NATIONAL_2002_NAMES } from './national-2002-names.ts'

export const NATIONAL_TEMPLATES = {
  bra: { name: '巴西', formation: '3-4-3', style: 'fluidCounter', color: '#f3ca21', accent: '#155a9c', blurb: '前场个人创造力、边中渗透与反击终结', profile: ['gk_sweeper', 'cb_ballplaying', 'w_dribbler', 'cm_creator', 'st_finisher'], names: 'Alves Costa Silva Rocha Santos Lima Nunes Reis Paz Mota Luz Neves Ramos Sousa Cruz Duarte Pires Leal Melo Bento' },
  ita: { name: '意大利', formation: '4-4-2', style: 'catenaccio', color: '#1470ca', accent: '#ffffff', blurb: '稳健防线体系、精准长传反击与门线防守', profile: ['gk_wall', 'cb_cover', 'fb_playmaker', 'cm_destroyer', 'st_poacher'], names: 'Rossi Costa Riva Moretti Conti Serra Leone Sala Greco Neri Bassi Valli Vitale Gallo Villa Fabbri Marini Grassi Ferri Caruso' },
  chn: { name: '中国', formation: '4-4-2', style: 'directCounter', color: '#c52224', accent: '#ffffff', blurb: '高强度拼抢、纪律防守与快速推进反击', profile: ['gk_shotstopper', 'cb_stopper', 'w_engine', 'cm_engine', 'st_runner'], names: '沈岳 方沛 唐川 王竞 刘舟 林海 郑达 裴江 季翔 陆遥 周宏 罗铭 李航 夏飞 孟扬 高骏 石磊 傅宁 秦岭 陈帆' },
  esp: { name: '西班牙', formation: '4-2-3-1', style: 'tikiTaka', color: '#b92d35', accent: '#ffce4b', blurb: '短传控制、中场节奏调度与肋部渗透', profile: ['gk_sweeper', 'cb_ballplaying', 'w_playmaker', 'cm_playmaker', 'st_false9'], names: 'Aranda Vega Cano Ríos Moya León Vidal Reina Lara López Cruz Pastor Soler Núñez Moro Costa Vela Ponce Sanz Torres' },
  por: { name: '葡萄牙', formation: '4-3-3', style: 'wingPlay', color: '#a63039', accent: '#249159', blurb: '边路技术突破、内切组织与前场灵巧串联', profile: ['gk_shotstopper', 'cb_cover', 'w_finisher', 'cm_mezzala', 'st_false9'], names: 'Amaro Dias Lopes Vaz Cruz Reis Moura Vale Brito Faria Lobo Lemos Gil Pinho Paiva Barros Coelho Pinto Simões Vidal' },
  arg: { name: '阿根廷', formation: '3-5-2', style: 'verticalTiki', color: '#7fcaeb', accent: '#ffffff', blurb: '中路推进、前腰/影锋穿插与高位反抢', profile: ['gk_sweeper', 'cb_stopper', 'w_playmaker', 'cm_creator', 'st_runner'], names: 'Arias Mesa Vidal Solís Díaz Alonso Romero Vera Ledesma Paz Cano Cruz Luna Vega Núñez Ojeda Paredes Correa Sosa Molina' },
  eng: { name: '英格兰', formation: '4-4-2', style: 'longBall', color: '#eeeef2', accent: '#ad1937', blurb: '高节奏冲击、两翼传中与定位球制空', profile: ['gk_wall', 'cb_cover', 'w_crosser', 'cm_box2box', 'st_target'], names: 'Bennett Hall Shaw Cole Ford Ellis Rowe West Walsh Stone Blake Green Reed Dean Lee Moore Grant Holt Moss Wood' },
  ger: { name: '德国', formation: '3-5-2', style: 'highPress', color: '#eee8de', accent: '#292929', blurb: '整体压迫、高空对抗、禁区控制与门将稳健', profile: ['gk_wall', 'cb_stopper', 'w_engine', 'cm_box2box', 'st_target'], names: 'Schulz Stahl Berger Braun Wolf Bauer Beck Kern Jung Graf Vogel Hahn Keller Klein Frank Busse Lorenz Seitz Sommer Koch' },
} as const satisfies Record<string, { name: string; formation: ElevenFormationId; style: StyleId; color: string; accent: string; blurb: string; profile: readonly PlayerStyle[]; names: string }>

export type NationalTemplateId = keyof typeof NATIONAL_TEMPLATES
export const NATIONAL_TEMPLATE_IDS = Object.keys(NATIONAL_TEMPLATES) as NationalTemplateId[]
export function isNationalTemplateId(value: unknown): value is NationalTemplateId {
  return typeof value === 'string' && Object.hasOwn(NATIONAL_TEMPLATES, value)
}

const PROFILE_POS: Record<Position, number> = { GK: 0, CB: 1, W: 2, CM: 3, ST: 4 }
const RESERVES: Position[] = ['GK', 'CB', 'W', 'CM', 'ST', 'CB', 'W', 'CM', 'ST']
const cache = new Map<NationalTemplateId, AITeam>()

/** 固定原型球员。席位只改变身份键，不改变属性、熟练度、外观或技能。 */
export function nationalTeam(templateId: NationalTemplateId, entryId: string): AITeam {
  let template = cache.get(templateId)
  if (!template) {
    const def = NATIONAL_TEMPLATES[templateId]
    const names = def.names.split(' ')
    const instructions = cloneInstructions(styleByRevision(def.style).instructions)
    const tactics = legacyTacticsFromInstructions(instructions)
    const slots = FORMATIONS[def.formation].slots
    const positions = [...slots.map(s => s.position), ...RESERVES]
    const players: LegendPlayerTuple[] = positions.map((pos, i) => {
      const of = PROFILE_POS[pos]
      const avg = i < 11 ? 81 + (i % 4) : 78 + (i % 3)
      const left = slots[i]?.y < 0.43 || i === 13 || i === 17
      return [names[i], names[i], def.name, pos, def.profile[of], avg, left ? 'L' : 'R']
    })
    const descriptor: LegendTeamDef = {
      id: `national-02-${templateId}`, club: def.name, clubEn: templateId.toUpperCase(), season: '', coach: '', tier: 'A',
      formationId: def.formation, color: def.color, accent: def.accent, tactics, note: '2002 国家队名单 · 战术原型', players,
    }
    template = buildHistoricTeam(descriptor, positions.length)
    const starters = new Set(template.lineup.starters.map(p => p.playerId))
    template.lineup.bench = template.players.filter(p => !starters.has(p.id)).slice(0, BENCH_SIZE).map(p => p.id)
    for (const p of template.players) p.appearanceId = playerAppearanceId(p)
    const realNames = NATIONAL_2002_NAMES[templateId]
    if (!realNames || realNames.length !== template.players.length) throw new Error(`Invalid 2002 roster: ${templateId}`)
    template.players.forEach((player, index) => {
      const [name, enName] = realNames[index].split('|')
      player.name = name
      player.enName = enName
    })
    template.lineup.tacticalStyle = def.style
    template.lineup.tacticalInstructions = instructions
    cache.set(templateId, template)
  }
  const team = structuredClone(template)
  const ids = new Map<string, string>()
  for (const p of team.players) {
    const originalId = p.id
    p.id = `${entryId}-p${p.number}`
    p.seedId = p.id
    p.condition = 100
    ids.set(originalId, p.id)
  }
  team.id = entryId
  for (const starter of team.lineup.starters) starter.playerId = ids.get(starter.playerId)!
  team.lineup.bench = team.lineup.bench.map(id => ids.get(id)!)
  team.starPlayerIds = team.starPlayerIds.map(id => ids.get(id)!)
  return team
}
