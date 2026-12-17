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
    .slice(0, 8)

  if (!partners.length) return '<p class="hint">共同上场或参加配合训练后建立默契；达到 50% 时按双方职责小类随机觉醒专属双人默契技。</p>'

  const lockHeader = `<div class="row-line"><small class="muted">手动锁定：${lockList.length} / ${CHEMISTRY_MAX_ACTIVE_BONDS}（场上最多同时激活 ${CHEMISTRY_MAX_ACTIVE_BONDS} 条默契技）</small></div>`
  const rows = partners.map(({ partner, key, value, bond, locked, active }) => {
    const pair = game.chemistry![key]
    const tier = chemistryTierLabel(value)
    const passTip = `共同上场 ${Math.round(pair.minutes)} 分钟；双人传球配合评分最多 +${(CHEMISTRY_PASS_MAX_BONUS * value / 100).toFixed(1)}（传中 85%、长传 60%）`
    if (bond) {
      const rolePairText = `${ROLES[bond.roles[0]].label}×${ROLES[bond.roles[1]].label}`
      const activeBadge = active ? ' <small class="badge">首发激活</small>' : ''
      const lockBtn = `<button class="btn-xs ${locked ? 'active' : ''}" data-action="toggle-chemistry-lock" data-player="${esc(player.id)}" data-partner="${esc(partner.id)}" title="${locked ? '取消锁定该默契技' : '手动锁定优先激活（每人最多 3 个）'}">${locked ? '已锁定' : '锁定'}</button>`
      const tierHint = bond.tier === 3 ? '已满阶 100%' : bond.tier === 2 ? '二阶（100% 升级至 6.0%–13.0%）' : '一阶（80% 升级至 4.0%–8.0%）'
      return `<div class="row-line" style="flex-wrap:wrap;gap:4px 8px">
        <span><button class="name-btn" data-action="chemistry-detail" data-player="${esc(partner.id)}">${esc(partner.name)}${tier ? ` <small class="muted">· ${tier}</small>` : ''}</button>${activeBadge}</span>
        <span style="display:inline-flex;align-items:center;gap:6px" title="${esc(passTip)}"><strong>【${esc(bond.label)}】 +${bond.pct.toFixed(1)}%</strong> <small class="muted">(${value.toFixed(1)}/100)</small> ${lockBtn}</span>
        <small class="muted" style="width:100%">触发：${esc(bond.condition)} · ${esc(bond.desc)}（${esc(rolePairText)} · ${tierHint}）</small>
      </div>`
    }
    return `<div class="row-line"><button class="name-btn" data-action="chemistry-detail" data-player="${esc(partner.id)}">${esc(partner.name)}</button><span title="${esc(passTip)}">${value.toFixed(1)} <small class="muted">/ 100 · 50% 觉醒双人默契技 · ${Math.round(pair.minutes)} 分钟</small></span></div>`
  }).join('')
  return lockHeader + rows
}
