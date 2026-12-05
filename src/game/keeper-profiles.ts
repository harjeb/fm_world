import { seedById, styleSkillFor } from './data/players.ts'
import { starKeeperProfile } from './data/star-keepers.ts'
import { canLearnSkill } from './data/skills.ts'
import type { Player, SkillId, SkillTier } from './types.ts'

type SkillBuild = { skills?: SkillId[]; skillTiers?: Partial<Record<SkillId, SkillTier>> }

export function keeperLoadoutFor(player: Pick<Player, 'id' | 'seedId' | 'starKey' | 'enName' | 'positions' | 'style'>) {
  if (!((player.positions?.GK ?? 0) > 0)) return undefined
  const ordinary = seedById(player.starKey ?? player.seedId)
  if (!ordinary || ordinary.pos !== 'GK' || ordinary.enName !== player.enName) return undefined
  const profile = starKeeperProfile(ordinary.id)
  return profile && { ...profile, legacySkill: styleSkillFor(ordinary.style) }
}

/** Replace only a surviving copy of the inherited signature slot. Keep chosen/learned skills and slot counts. */
export function upgradeKeeperSignature(build: SkillBuild, loadout: NonNullable<ReturnType<typeof keeperLoadoutFor>>, original = false): boolean {
  const { legacySkill, skill } = loadout
  if (legacySkill === skill || !build.skills?.includes(legacySkill) || build.skills.includes(skill)) return false
  const tier = build.skillTiers?.[legacySkill]
  if (tier !== 'rainbow' && !(original && tier === undefined)) return false
  build.skills = build.skills.map(id => id === legacySkill ? skill : id)
  const tiers = { ...build.skillTiers, [skill]: 'rainbow' as const }
  delete tiers[legacySkill]
  build.skillTiers = tiers
  return true
}

function upgradeOriginal(build: SkillBuild, loadout: NonNullable<ReturnType<typeof keeperLoadoutFor>>): boolean {
  if (upgradeKeeperSignature(build, loadout, true)) return true
  const skills = build.skills ?? []
  if (!skills.includes(loadout.skill)) {
    if (!canLearnSkill(skills, loadout.skill)) return false
    build.skills = [...skills, loadout.skill]
  } else if (build.skillTiers?.[loadout.skill] === 'rainbow') return false
  build.skillTiers = { ...build.skillTiers, [loadout.skill]: 'rainbow' }
  return true
}

export function upgradeNamedKeeper(player: Player, loadout = keeperLoadoutFor(player), trainingCandidate = false): boolean {
  if (!loadout) return false
  const original = !trainingCandidate && player.version === 0 && !player.equippedCardId && !player.baseSkills
  let changed = original ? upgradeOriginal(player, loadout) : upgradeKeeperSignature(player, loadout)
  if (player.traitId !== loadout.traitId || player.signatureSkill !== loadout.skill) {
    player.traitId = loadout.traitId
    player.signatureSkill = loadout.skill
    changed = true
  }
  if (player.baseSkills) {
    const base = { skills: player.baseSkills, skillTiers: player.baseSkillTiers }
    if (upgradeOriginal(base, loadout)) {
      player.baseSkills = base.skills
      player.baseSkillTiers = base.skillTiers
      changed = true
    }
  } else if ((player.version > 0 || player.equippedCardId) && player.baseSkillTiers?.[loadout.skill] !== 'rainbow') {
    // baseBuild reconstructs an unsaved original skill list from signatureSkill.
    player.baseSkillTiers = { ...player.baseSkillTiers, [loadout.skill]: 'rainbow' }
    changed = true
  }
  return changed
}
