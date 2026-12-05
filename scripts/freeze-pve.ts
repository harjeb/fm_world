import fs from 'node:fs'
import crypto from 'node:crypto'
import { LEGEND_TEAMS, isHighLegendTier } from '../src/game/data/legend-teams.ts'
import { PEAK_STAGES } from '../src/game/data/peak-stages.generated.ts'
import { CUP_TEAM_POOLS } from '../src/game/data/cup-teams.generated.ts'
import { PEAK_BOSS_POTENTIAL } from '../src/game/data/peak-boss-teams.ts'
import { LEGEND_TIER_CA, buildHistoricTeam, legendTierTargets } from '../src/game/legend.ts'
import { alignHighCaTeam, alignPveStrength, applyStarPotential, startingCa } from '../src/game/pve-strength.ts'
import type { AITeam } from '../src/game/types.ts'
import { validateLineup } from '../src/game/squad.ts'
import { skillCapacity, skillCategory } from '../src/game/data/skills.ts'
import { legendCoachForClub } from '../src/game/legend-coaches.ts'

const legends: Record<string, AITeam> = {}, peak: Record<string, AITeam> = {}, cups: Record<string, AITeam> = {}
const legendTargets = legendTierTargets()
for (const def of LEGEND_TEAMS) {
  const align = isHighLegendTier(def.tier) ? alignHighCaTeam : alignPveStrength
  legends[def.id] = align(buildHistoricTeam(def), legendTargets.get(def.id)!)
}
for (const stage of PEAK_STAGES) {
  const team = alignPveStrength(buildHistoricTeam(stage.team), stage.targetCa)
  peak[String(stage.stage)] = stage.kind === 'special' ? applyStarPotential(team, PEAK_BOSS_POTENTIAL) : team
}
for (const pool of Object.values(CUP_TEAM_POOLS)) for (const def of pool) cups[def.id] = alignPveStrength(buildHistoricTeam(def), def.targetCa!)
for (const team of [...Object.values(legends), ...Object.values(peak), ...Object.values(cups)]) {
  const check = validateLineup(team.players, team.lineup)
  if (!check.valid) throw new Error(`${team.id}: ${check.errors.join('；')}`)
  if (new Set(team.players.map((p) => p.enName)).size !== 16) throw new Error(`${team.id}: 球员重名`)
}
for (let i = 1; i < 100; i++) if (startingCa(peak[String(i)]) > startingCa(peak[String(i + 1)]) + 1e-6) throw new Error(`关卡 ${i}→${i + 1} CA 倒退`)
for (const stage of PEAK_STAGES.filter((item) => item.kind === 'special')) {
  const team = peak[String(stage.stage)]
  const minPa = Math.min(...team.players.map((player) => player.pa))
  const maxPa = Math.max(...team.players.map((player) => player.pa))
  if (minPa < 1330 || maxPa > 1470) throw new Error(`特别关 ${stage.stage}: 球星上限越界 ${minPa.toFixed(0)}–${maxPa.toFixed(0)}`)
  const tsubasa = team.players.find((player) => player.enName === 'Tsubasa Ozora')
  if (tsubasa && ['passing', 'shooting', 'dribbling', 'tackling', 'strength', 'speed', 'acceleration'].every((k) => tsubasa.ceilings[k as keyof typeof tsubasa.ceilings] >= 1499)) {
    throw new Error('特别关 50: 大空翼不能设计为全满 1500')
  }
}
for (const def of LEGEND_TEAMS) {
  const team = legends[def.id]
  const ca = startingCa(team), [min, max] = LEGEND_TIER_CA[def.tier]
  if (ca < min - 1e-6 || ca > max + 1e-6) throw new Error(`${def.id}: ${def.tier} 档 CA ${ca.toFixed(1)} 不在 ${min}–${max}`)
  if (!isHighLegendTier(def.tier)) continue
  if (!legendCoachForClub(team.legendCoachClubId) || !team.lineup.autoShout) throw new Error(`${def.id}: 缺少传奇教练或自动喊话`)
  for (const player of team.players) {
    if (player.skills.some(id => player.skillTiers?.[id] !== 'rainbow') ||
        (['main', 'auxiliary'] as const).some(category => player.skills.filter(id => skillCategory(id) === category).length !== skillCapacity(category))) {
      throw new Error(`${def.id}: ${player.name} 未装满彩色技能`)
    }
  }
}
const body = { version: 2, legends, peak, cups }
const hash = crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex')
fs.writeFileSync('src/game/data/pve-snapshots.generated.json', JSON.stringify({ ...body, hash }) + '\n')
console.log(`冻结 ${Object.keys(legends).length} 传奇 + ${Object.keys(peak).length} 巅峰 + ${Object.keys(cups).length} 杯赛，完整属性/首发/替补；SHA256 ${hash}`)
