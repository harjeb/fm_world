import type { Player, RoleId } from '../game/types.ts'
import {
  CHEMISTRY_MAX_ACTIVE_BONDS,
  CHEMISTRY_PASS_MAX_BONUS,
  chemistryBondSnapshot,
  chemistryKey,
  chemistryOf,
  chemistrySnapshot,
  chemistryTierLabel,
  inferPlayerPrimaryRole,
  selectActiveChemistryBonds,
} from '../game/chemistry.ts'
import { ROLES } from '../game/data/roles.ts'
import { serverNow } from '../online.ts'
import { game } from './state.ts'
import { esc } from './format.ts'

export function chemistryPartners(player: Player, candidates: Player[] = game.roster): string {
  const now = serverNow()
  const gameDayMs = game.season.gameDayMs
  const ids = [player.id, ...candidates.filter(p => p.id !== player.id).map(p => p.id)]
  const rolesByPlayer: Record<string, RoleId> = {}
  for (const s of game.lineup.starters) rolesByPlayer[s.playerId] = s.role
  for (const p of candidates) if (!rolesByPlayer[p.id]) rolesByPlayer[p.id] = inferPlayerPrimaryRole(p)
  if (!rolesByPlayer[player.id]) rolesByPlayer[player.id] = inferPlayerPrimaryRole(player)

  const scores = chemistrySnapshot(game.chemistry, ids, now, gameDayMs)
  const bonds = chemistryBondSnapshot(game.chemistry, ids, now, gameDayMs, rolesByPlayer)
  const lockList = game.chemistryLocks?.[player.id] ?? []
  const lockSet = new Set(lockList)

  const starterIds = game.lineup.starters.map(s => s.playerId)
  const activeSet = new Set(
    starterIds.includes(player.id)
      ? selectActiveChemistryBonds(player.id, starterIds, scores, bonds, game.chemistryLocks, chemistryKey).map(item => item.partnerId)
      : [],
  )

  const partners = candidates
    .filter(p => p.id !== player.id)
    .map(partner => {
      const key = chemistryKey(player.id, partner.id)
      const value = chemistryOf(game.chemistry, player.id, partner.id, now, gameDayMs)
      return { partner, key, value, bond: bonds[key], locked: lockSet.has(partner.id), active: activeSet.has(partner.id) }
    })
    .filter(item => item.value > 0)
    .sort((a, b) =>
      Number(b.locked) - Number(a.locked)
      || Number(!!b.bond) - Number(!!a.bond)
      || (b.bond?.pct ?? 0) - (a.bond?.pct ?? 0)
      || b.value - a.value)

  const rows = partners.map(({ partner, key, value, bond, locked, active }) => {
    const minutes = Math.round(game.chemistry![key].minutes)
    const passTip = `双人传球配合评分最多 +${(CHEMISTRY_PASS_MAX_BONUS * value / 100).toFixed(1)}（传中 85%、长传 60%）`
    const next = value < 50 ? '50% 觉醒' : value < 80 ? '80% 进阶' : value < 100 ? '100% 圆满' : '已满阶'
    return `<div class="chem-pair">
      <div>
        <button type="button" class="name-btn" data-action="chemistry-detail" data-player="${esc(partner.id)}">${esc(partner.name)}</button>
        <small>共同上场 ${minutes} 分钟</small>
      </div>
      <div title="${esc(passTip)}">
        <div class="chem-score"><strong>${value.toFixed(1)}%</strong><span>${next}</span></div>
        <div class="chem-track"><div style="width:${value}%"></div></div>
      </div>
      ${bond ? `<div>
        <b>${esc(bond.label)} +${bond.pct.toFixed(1)}%</b> · ${chemistryTierLabel(value)}${active ? ' <span class="badge">首发激活</span>' : ''}
        <small>${esc(ROLES[bond.roles[0]].label)} × ${esc(ROLES[bond.roles[1]].label)} · ${esc(bond.condition)} · ${esc(bond.desc)}</small>
      </div>
      <button type="button" class="btn small ${locked ? 'primary' : ''}" aria-pressed="${locked}" data-action="toggle-chemistry-lock" data-player="${esc(player.id)}" data-partner="${esc(partner.id)}">${locked ? '取消锁定' : '锁定搭档'}</button>` : ''}
    </div>`
  }).join('')
  return `<section class="player-chemistry">
    <div class="chem-summary">
      <strong>默契搭档 · ${partners.length} 人</strong>
      <span>已觉醒 ${partners.filter(p => p.bond).length} · 已锁定 ${lockList.length} / ${CHEMISTRY_MAX_ACTIVE_BONDS}</span>
    </div>
    <p class="hint">共同上场或参加配合训练可提升默契。达到 50% 觉醒双人默契技，80% 进阶，100% 圆满。锁定搭档后，同场时优先激活，每人最多同时激活 ${CHEMISTRY_MAX_ACTIVE_BONDS} 条。</p>
    ${rows || '<p class="hint">还没有默契记录。试着让这名球员和固定搭档一起首发。</p>'}
    <details><summary>默契技如何生效？</summary>
      <p class="hint">首次觉醒时，根据双方职责随机获得一项配合技。比赛中满足对应条件才会触发。三档加成依次为 1%–3%、4%–8%、6%–13%。双人传球的配合评分最多再加 5 分。换卡保留默契，超过 21 天未合作则移除。</p>
    </details>
  </section>`
}
