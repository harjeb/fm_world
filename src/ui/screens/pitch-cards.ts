import '../pitch-cards.css'
import type { SkillBookId } from '../../game/types.ts'
import { beijingDayIndex } from '../../game/calendar.ts'
import { SKILLS } from '../../game/data/skills.ts'
import { skillEffectText } from '../../game/data/skill-effects.ts'
import { hasLegendBook, legendBookLabel } from '../../game/legend-books.ts'
import {
  buildOwnedDeckFromCollection,
  canClaimDailyPitchCardPacks,
  COACH_STYLE_LABELS,
  COLLECTIBLE_PITCH_CARDS,
  computeShotPower,
  currentPitchCardTier,
  defenderGuardValue,
  effectiveCardCost,
  goalLineDefense,
  hasActivePlayerInZone,
  isPitchCardBookUnlocked,
  isT1NoShot,
  MASTER_GHOST_SNAPSHOTS,
  maxCopiesForCard,
  nextZoneTowardGoal,
  pickBestShooter,
  PITCH_CARD_DUST_CRAFT_COST,
  PITCH_CARD_DUST_REFUND,
  PITCH_CARD_PACK_RATES,
  PITCH_CARDS,
  PITCH_CARDS_BY_RARITY,
  PITCH_CARDS_DAILY_FREE_PACKS,
  PITCH_CARDS_DECK_SIZE,
  PITCH_CARDS_DUPLICATE_FALLBACK_POINTS,
  PITCH_CARDS_MAX_BOARD_PLAYERS,
  PITCH_CARDS_MAX_ZONE_PLAYERS,
  PITCH_CARDS_MIN_SEASON,
  PITCH_CARDS_PER_PACK,
  PITCH_CARDS_PRACTICE_PACK_DAILY_LIMIT,
  PITCH_CARDS_REWARD_BOOKS,
  PITCH_CARDS_TIERS,
  PITCH_CARDS_WIN_GOALS,
  pitchCardRankLabel,
  shooterIgnoresBlockers,
  STARTER_PITCH_CARD_DECKS,
  totalBoardOutfield,
  zoneLabelForPlayer,
  zonePower,
  type PitchCardCoachStyle,
  type PitchCardDef,
  type PitchCardId,
  type PitchCardLadderState,
  type PitchCardMatchState,
  type PitchCardMove,
  type PitchCardRarity,
  type PitchCardType,
  type PitchCardZone,
} from '../../game/events/pitch-cards/index.ts'
import {
  applySeasonEventAction,
  ensurePitchCards,
  featuredEventForSeason,
  type SeasonEventActionBody,
} from '../../game/events/season-events.ts'
import { isOnlineMode, seasonEventActionOnline, serverNow } from '../../online.ts'
import { bookTitle, panel, tag } from '../components.ts'
import { esc } from '../format.ts'
import { game, ui } from '../state.ts'

export type PitchCardsTab = 'play' | 'packs' | 'deck' | 'rewards'

export const pitchCardsUi: {
  tab: PitchCardsTab
  selectedHandIndex: number | null
  subPendingZone: PitchCardZone | null
  deckFilter: 'all' | PitchCardType
  rarityFilter: 'all' | PitchCardRarity
  ownedOnly: boolean
  deckDraft: PitchCardId[] | null
  deckNameDraft: string | null
  coachStyleDraft: PitchCardCoachStyle | null
  practiceOpponentId: string
} = {
  tab: 'play',
  selectedHandIndex: null,
  subPendingZone: null,
  deckFilter: 'all',
  rarityFilter: 'all',
  ownedOnly: false,
  deckDraft: null,
  deckNameDraft: null,
  coachStyleDraft: null,
  practiceOpponentId: '',
}

const RARITY_ORDER: Record<PitchCardRarity, number> = { epic: 3, rare: 2, common: 1 }

function resetPlaySelection(): void {
  pitchCardsUi.selectedHandIndex = null
  pitchCardsUi.subPendingZone = null
}

function ensureDeckDraft(ladder: PitchCardLadderState): {
  cards: PitchCardId[]
  deckName: string
  coachStyle: PitchCardCoachStyle
} {
  if (!pitchCardsUi.deckDraft || pitchCardsUi.deckDraft.length > PITCH_CARDS_DECK_SIZE) {
    pitchCardsUi.deckDraft = [...ladder.deck]
  }
  if (pitchCardsUi.deckNameDraft === null) pitchCardsUi.deckNameDraft = ladder.deckName
  if (!pitchCardsUi.coachStyleDraft) pitchCardsUi.coachStyleDraft = ladder.coachStyle
  return {
    cards: pitchCardsUi.deckDraft,
    deckName: pitchCardsUi.deckNameDraft,
    coachStyle: pitchCardsUi.coachStyleDraft,
  }
}

function formatCoinsWan(coins: number): string {
  return `${Math.round(coins / 10_000)} 万`
}

function renderCardTypeBadge(type: PitchCardType, pos?: string): string {
  if (type === 'player') return `球员 · ${pos ?? ''}`
  if (type === 'action') return '赛场动作'
  return '教练喊话'
}

function renderRarityBadge(rarity: PitchCardRarity): string {
  const label = rarity === 'epic' ? '紫卡' : rarity === 'rare' ? '蓝卡' : '白卡'
  return `<span class="pc-rarity-badge rarity-${rarity}">${label}</span>`
}

function renderCardStatsLine(c: PitchCardDef): string {
  if (c.type !== 'player') return ''
  if (c.pos === 'GK') return ` · 扑救 ${c.save}`
  const gv = defenderGuardValue(c)
  const guard = gv > 0 ? ` · 协防+${gv}` : ''
  return ` · 战力 ${c.power} · 体能 ${c.stamina}${guard}`
}

function computeCollectionStats(ladder: PitchCardLadderState): {
  uniqueOwned: number
  totalUnique: number
  epicOwned: number
  epicTotal: number
  rareOwned: number
  rareTotal: number
  commonOwned: number
  commonTotal: number
} {
  const col = ladder.collection ?? {}
  let uniqueOwned = 0
  let epicOwned = 0
  let rareOwned = 0
  let commonOwned = 0
  for (const c of COLLECTIBLE_PITCH_CARDS) {
    if ((col[c.id] ?? 0) > 0) {
      uniqueOwned++
      if (c.rarity === 'epic') epicOwned++
      else if (c.rarity === 'rare') rareOwned++
      else commonOwned++
    }
  }
  return {
    uniqueOwned,
    totalUnique: COLLECTIBLE_PITCH_CARDS.length,
    epicOwned,
    epicTotal: PITCH_CARDS_BY_RARITY.epic.length,
    rareOwned,
    rareTotal: PITCH_CARDS_BY_RARITY.rare.length,
    commonOwned,
    commonTotal: PITCH_CARDS_BY_RARITY.common.length,
  }
}

function renderActiveMatchBoard(match: PitchCardMatchState): string {
  const me = match.sides[0]
  const opp = match.sides[1]
  const myTurn = !match.ended && match.activeSide === 0
  const selectedCard =
    pitchCardsUi.selectedHandIndex !== null && me.hand[pitchCardsUi.selectedHandIndex]
      ? PITCH_CARDS[me.hand[pitchCardsUi.selectedHandIndex]]
      : null
  const selectingOutfield = Boolean(selectedCard && selectedCard.type === 'player' && selectedCard.pos !== 'GK')

  const meGk = PITCH_CARDS[me.gkId]
  const oppGk = PITCH_CARDS[opp.gkId]
  const meGoalDef = goalLineDefense(match, me)
  const oppGoalDef = goalLineDefense(match, opp)

  const canBaseAdv =
    myTurn &&
    me.ap >= 1 &&
    !me.usedBaseAdv &&
    match.ballOwner === 0 &&
    match.ballZone !== 2 &&
    hasActivePlayerInZone(me, match.ballZone) &&
    !(isT1NoShot(match, 0) && nextZoneTowardGoal(0, match.ballZone) === 2)
  const canBaseShot =
    myTurn &&
    me.ap >= 1 &&
    !me.usedBaseShot &&
    match.ballOwner === 0 &&
    match.ballZone === 2 &&
    hasActivePlayerInZone(me, 2) &&
    !isT1NoShot(match, 0)
  const canBaseSteal =
    myTurn && me.ap >= 1 && !me.usedBaseSteal && match.ballOwner === 1 && hasActivePlayerInZone(me, match.ballZone)

  let baseShotText = '基础射门 (1 AP)'
  if (match.ballOwner === 0 && match.ballZone === 2 && hasActivePlayerInZone(me, 2)) {
    const sh = pickBestShooter(me, 2, 0)!
    const ignoreBlockers = shooterIgnoresBlockers(me, 2, sh)
    const pwr = computeShotPower(me, 2, sh, 0)
    const expectedDef = goalLineDefense(match, opp, { ignoreBlockers })
    baseShotText = `基础射门 1AP (威力 ${pwr} vs 防线 ${expectedDef})`
  }
  const baseAdvText =
    match.ballOwner === 0 && match.ballZone !== 2
      ? `基础推进 1AP (我 ${zonePower(match, me, match.ballZone, 'attack')} vs 敌 ${zonePower(match, opp, match.ballZone, 'defend')})`
      : '基础推进 (1 AP)'
  const baseStealText =
    match.ballOwner === 1 && hasActivePlayerInZone(me, match.ballZone)
      ? `基础逼抢 1AP (我 ${zonePower(match, me, match.ballZone, 'steal')} vs 敌 ${zonePower(match, opp, match.ballZone, 'defend')})`
      : '基础逼抢 (1 AP)'

  const promptText = match.ended
    ? match.winner === 0
      ? `终场胜利！最终比分 ${me.score}:${opp.score}（共 ${match.round} 回合），可返回大厅再开一局。`
      : `遗憾落败（${me.score}:${opp.score}，共 ${match.round} 回合），去开包或升级卡组再来挑战！`
    : pitchCardsUi.subPendingZone !== null
      ? '区域或全场已满 5 人：请点击球场上带黄框的己方球员将其换下。'
      : selectingOutfield
        ? `请点击【己方后场 / 中场 / 敌方后场】部署 ${selectedCard!.name}。`
        : isT1NoShot(match, 0)
          ? '先手第 1 回合（2 AP）：可铺球员或喊话，本回合暂禁攻入敌方禁区射门。'
          : match.ballOwner === 0
            ? `我方在【${zoneLabelForPlayer(match.ballZone)}】控球：推进到敌方后场（或中场远射）即可破门，先入 ${PITCH_CARDS_WIN_GOALS} 球胜！`
            : `对手在【${zoneLabelForPlayer(match.ballZone)}】控球：可在球区逼抢夺权，或在己方后场补后卫、升级门将。`

  const renderZoneSide = (side: 0 | 1, z: PitchCardZone): string => {
    const ps = match.sides[side]
    const list = ps.zones[z]
    if (!list.length) {
      return `<div class="muted" style="font-size:11px;text-align:center;padding:12px 0;opacity:.45">${side === 0 ? '我方空位' : '对手空位'}</div>`
    }
    return list
      .map((bp) => {
        const d = PITCH_CARDS[bp.cardId]
        const canSub =
          side === 0 &&
          pitchCardsUi.subPendingZone !== null &&
          (me.zones[pitchCardsUi.subPendingZone].length >= PITCH_CARDS_MAX_ZONE_PLAYERS ? z === pitchCardsUi.subPendingZone : true)
        const dots = Array.from(
          { length: bp.maxStamina },
          (_, i) => `<span class="pc-stam-dot ${i < bp.stamina ? '' : 'is-empty'}"></span>`,
        ).join('')
        const gv = defenderGuardValue(d)
        const guardText = gv > 0 ? ` · 协防+${gv}` : ''
        const statusBadges = `${bp.shield ? ' <span title="铁人护盾：抵消下次扣体">🛡️</span>' : ''}${
          bp.locked ? ' <span title="被贴身盯防锁死至其回合结束">🔒</span>' : ''
        }`
        return `<div class="pc-unit rarity-${d.rarity} ${side === 1 ? 'is-opp' : ''} ${bp.locked ? 'is-locked' : ''} ${bp.shield ? 'has-shield' : ''} ${canSub ? 'is-sub-target' : ''}" ${
          canSub ? `data-action="pc-sub-victim" data-zone="${z}" data-uid="${bp.uid}"` : ''
        }>
          <div class="pc-unit-top">
            <span>${esc(d.name)}${statusBadges}</span>
            <span class="pc-stam-dots" title="体能 ${bp.stamina}/${bp.maxStamina}">${dots}</span>
          </div>
          <div class="muted" style="font-size:10px">${bp.locked ? '<b>已盯防锁死</b>' : `战力 <b>${d.power ?? 0}</b>${guardText}`}</div>
        </div>`
      })
      .join('')
  }

  const zonesHtml = ([0, 1, 2] as PitchCardZone[])
    .map((z) => {
      const hasBall = match.ballZone === z
      const selectable = myTurn && selectingOutfield && pitchCardsUi.subPendingZone === null
      const stripClass = hasBall ? (match.ballOwner === 0 ? 'is-me' : 'is-opp') : ''
      const stripText = hasBall
        ? `⚽ ${match.ballOwner === 0 ? '我方持球' : '对手持球'}`
        : '—'
      const myP = zonePower(match, me, z, match.ballOwner === 0 ? 'attack' : 'steal')
      const oppP = zonePower(match, opp, z, 'defend')
      return `<div class="pc-zone ${hasBall ? 'has-ball' : ''} ${selectable ? 'is-selectable' : ''}" ${
        selectable ? `data-action="pc-deploy-zone" data-zone="${z}"` : ''
      }>
        <div class="pc-zone-head">
          <b>${zoneLabelForPlayer(z)}</b>
          <span>战力 我${myP} : 敌${oppP}</span>
        </div>
        <div class="pc-zone-side">${renderZoneSide(1, z)}</div>
        <div class="pc-ball-strip ${stripClass}">${stripText}</div>
        <div class="pc-zone-side">${renderZoneSide(0, z)}</div>
      </div>`
    })
    .join('')

  const handHtml = me.hand
    .map((id, idx) => {
      const c = PITCH_CARDS[id]
      const cost = effectiveCardCost(c, me)
      const discounted = cost < c.cost
      const stats =
        c.type === 'player'
          ? c.pos === 'GK'
            ? `<div style="font-size:11px;opacity:.92">扑救 <b>${c.save}</b></div>`
            : `<div style="font-size:11px;opacity:.92">战力 <b>${c.power}</b> · 体能 <b>${c.stamina}</b></div>`
          : ''
      return `<button class="pc-hand-card type-${c.type} rarity-${c.rarity} ${pitchCardsUi.selectedHandIndex === idx ? 'is-selected' : ''}" data-action="pc-card-click" data-index="${idx}" ${
        !myTurn ? 'disabled' : ''
      }>
        <div>
          <div class="row-between" style="gap:4px">
            <b style="font-size:12px">${esc(c.name)}</b>
            <span class="pc-cost-badge ${discounted ? 'is-discount' : ''}">${cost}</span>
          </div>
          <div class="row-between" style="gap:4px;margin:3px 0">
            <span class="muted" style="font-size:10px">${renderCardTypeBadge(c.type, c.pos)}</span>
            ${renderRarityBadge(c.rarity)}
          </div>
          ${stats}
        </div>
        <div style="font-size:11px;line-height:1.3;color:#d1fae5">${esc(c.desc)}</div>
      </button>`
    })
    .join('')

  const lastGoal = match.lastGoalEvent
  const goalBanner = lastGoal
    ? `<div class="pc-goal-banner">
        <span>⚽ GOAL!! ${lastGoal.scorerSide === 0 ? '我方破门!' : '对手进球!'} · ${esc(lastGoal.scorerName)}（威力 ${lastGoal.power} &gt; 防线 ${lastGoal.defense}）</span>
        <span>比分 ${lastGoal.scoreHome} : ${lastGoal.scoreAway}</span>
      </div>`
    : ''

  return `
    <div class="pc-board-layout">
      <div class="pc-board-main">
        <div class="pc-status-row is-opp">
          <div class="pc-chips">
            <b>🤖 ${esc(opp.ownerName)} · ${esc(opp.deckName)}</b>
            ${tag(COACH_STYLE_LABELS[opp.coachStyle], '')}
            <span class="pc-chip">比分 <b>${me.score} : ${opp.score}</b>（先入 ${PITCH_CARDS_WIN_GOALS} 球胜）</span>
            <span class="pc-chip">第 <b>${match.round}</b> 回合</span>
            <span class="pc-chip">对手手牌 <b>${opp.hand.length}</b> · 牌库 <b>${opp.deck.length}</b></span>
          </div>
        </div>

        ${goalBanner}

        <div class="pc-pitch">
          <div class="pc-goal-box">
            <small class="muted">己方球门</small>
            <div class="pc-gk-card">
              <div style="font-size:11px;font-weight:700">${esc(meGk.name)}</div>
              <div class="pc-gk-save">扑救 ${meGk.save}</div>
              <div class="muted" style="font-size:10px">${esc(meGk.desc)}</div>
            </div>
            <div class="pc-chip">门线防线 <b>${meGoalDef}</b></div>
          </div>

          ${zonesHtml}

          <div class="pc-goal-box">
            <small class="muted">敌方球门</small>
            <div class="pc-gk-card is-opp">
              <div style="font-size:11px;font-weight:700">${esc(oppGk.name)}</div>
              <div class="pc-gk-save">扑救 ${oppGk.save}</div>
              <div class="muted" style="font-size:10px">${esc(oppGk.desc)}</div>
            </div>
            <div class="pc-chip">门线防线 <b>${oppGoalDef}</b></div>
          </div>
        </div>

        <div class="pc-prompt">
          <span>${esc(promptText)}</span>
          ${
            pitchCardsUi.selectedHandIndex !== null || pitchCardsUi.subPendingZone !== null
              ? '<button class="btn small" data-action="pc-cancel-select">取消选择</button>'
              : ''
          }
        </div>

        <div class="pc-status-row is-me">
          <div class="pc-chips">
            <b>🧑‍💼 ${esc(me.ownerName)} · ${esc(me.deckName)}</b>
            <span class="pc-chip">AP <b>${me.ap}/${me.maxAp}</b></span>
            <span class="pc-chip">牌库 <b>${me.deck.length}</b> · 弃牌 <b>${me.discard.length}</b></span>
            <span class="pc-chip">外场 <b>${totalBoardOutfield(me)}/${PITCH_CARDS_MAX_BOARD_PLAYERS}</b></span>
          </div>
          <div class="pc-chips">
            ${me.turnPowerBonus > 0 ? tag(`本回合全队战力与射门 +${me.turnPowerBonus}`, 'good') : ''}
            ${me.nextCardDiscount > 0 ? tag(`下张牌费 -${me.nextCardDiscount} AP`, 'gold') : ''}
          </div>
        </div>

        <div class="pc-cmd-bar">
          <div class="pc-chips">
            ${
              match.ballOwner === 0 && match.ballZone !== 2
                ? `<button class="btn small" data-action="pc-base-advance" ${!canBaseAdv ? 'disabled' : ''}>${esc(baseAdvText)}</button>`
                : match.ballOwner === 0 && match.ballZone === 2
                  ? `<button class="btn small" data-action="pc-base-shot" ${!canBaseShot ? 'disabled' : ''}>${esc(baseShotText)}</button>`
                  : `<button class="btn small" data-action="pc-base-steal" ${!canBaseSteal ? 'disabled' : ''}>${esc(baseStealText)}</button>`
            }
          </div>
          <div class="pc-chips">
            ${
              match.ended
                ? `<button class="btn primary" data-action="pc-start-match" data-mode="${match.mode}">再来一局</button>`
                : `<button class="btn small" data-action="pc-forfeit">认输</button>
                   <button class="btn primary" data-action="pc-end-turn" ${!myTurn ? 'disabled' : ''}>结束回合</button>`
            }
          </div>
        </div>

        <div>
          <div class="row-between" style="margin-bottom:4px">
            <small class="muted">我方手牌（${me.hand.length}/7 · 每回合抽 1 张）</small>
            <small class="muted">先入 ${PITCH_CARDS_WIN_GOALS} 球直接胜 ｜ 牌库与手牌耗尽判负</small>
          </div>
          <div class="pc-hand-grid">${handHtml || '<span class="muted">当前无手牌</span>'}</div>
        </div>
      </div>

      <aside class="pc-log-box">
        <b>实战战报</b>
        ${match.logs
          .slice(0, 35)
          .map((l) => `<div class="pc-log-row kind-${l.kind}">[R${l.round}] ${esc(l.text)}</div>`)
          .join('')}
      </aside>
    </div>
  `
}

function renderLobby(ladder: PitchCardLadderState, isRankedOpen: boolean, now: number): string {
  const tier = currentPitchCardTier(ladder)
  const defTotal = ladder.defenseReport.wins + ladder.defenseReport.losses
  const defRate = defTotal > 0 ? `${Math.round((ladder.defenseReport.wins / defTotal) * 100)}%` : '暂无防守记录'
  const summary = ladder.lastSummary
  const stats = computeCollectionStats(ladder)
  const dailyReady = canClaimDailyPitchCardPacks(ladder, now)

  const summaryHtml = summary
    ? `<div class="pc-prompt" style="margin-bottom:10px">
        <span>上局${summary.mode === 'ranked' ? '天梯' : '练习'}：<b>${summary.won ? '胜利' : '落败'}</b>（${summary.scoreMe}:${summary.scoreOpp} · ${summary.rounds} 回合）vs ${esc(summary.opponentName)}【${esc(summary.opponentDeckName)}】${
          summary.mode === 'ranked' ? ` · 积分 ${summary.mmrDelta >= 0 ? '+' : ''}${summary.mmrDelta}` : ''
        }${summary.packsAwarded ? ` · 奖励 +${summary.packsAwarded} 卡包` : ''}</span>
      </div>`
    : ''

  return `
    ${summaryHtml}
    ${panel(
      '异步幽灵天梯大厅（极简 2 球制 · 20 张卡组）',
      `<div class="pad">
        <div class="pc-chips" style="margin-bottom:12px">
          ${tag(`当前段位 · ${pitchCardRankLabel(ladder.mmr)}`, 'gold')}
          <span class="pc-chip">天梯分 <b>${ladder.mmr}</b>（最高 ${ladder.peakMmr}）</span>
          <span class="pc-chip">战绩 <b>${ladder.wins}胜 ${ladder.losses}负</b></span>
          <span class="pc-chip">评级 <b>${tier ?? '未定级'}</b></span>
          <span class="pc-chip">收藏 <b>${stats.uniqueOwned}/${stats.totalUnique}</b>（紫 ${stats.epicOwned}/${stats.epicTotal} · 蓝 ${stats.rareOwned}/${stats.rareTotal}）</span>
          <span class="pc-chip">卡包 <b>${ladder.packs}</b> · 牌尘 <b>${ladder.dust}</b></span>
          <span class="pc-chip">防守捷报 <b>${ladder.defenseReport.wins} 胜 / ${defTotal} 场 (${defRate})</b></span>
        </div>
        <p class="hint" style="margin-bottom:12px">
          当前出战卡组：<b>${esc(ladder.deckName)}</b>（${COACH_STYLE_LABELS[ladder.coachStyle]} · ${ladder.deck.length}/${PITCH_CARDS_DECK_SIZE} 张）。<br/>
          极简规则：三区比<b>战力</b>推进抢断，攻入敌方后场起脚破门（射门威力 &gt; 门线防线即进球），<b>先入 ${PITCH_CARDS_WIN_GOALS} 球直接获胜</b>！<br/>
          每包 <b>${PITCH_CARDS_PER_PACK} 张卡</b>（单张 <b>白 70% / 蓝 25% / 紫 5%</b>），首批 <b>${stats.totalUnique} 张</b>卡池（紫卡纯数值与特效碾压，白/蓝/紫同名上限均为 2 张），零氪金靠对战与每日领包集齐王牌！
        </p>
        <div class="btn-row" style="align-items:center;flex-wrap:wrap">
          ${
            isRankedOpen
              ? '<button class="btn primary" data-action="pc-start-match" data-mode="ranked">开始正式天梯对决</button>'
              : `<button class="btn" disabled>正式天梯将于 S${PITCH_CARDS_MIN_SEASON} 开放</button>`
          }
          <button class="btn ${isRankedOpen ? '' : 'primary'}" data-action="pc-start-match" data-mode="practice">开启自由练习对局</button>
          <select id="pc-practice-opp-select" data-action="pc-change-practice-opp">
            <option value="">随机匹配名帅幽灵</option>
            ${MASTER_GHOST_SNAPSHOTS.map(
              (g) =>
                `<option value="${g.id}" ${pitchCardsUi.practiceOpponentId === g.id ? 'selected' : ''}>${esc(g.ownerName)} · ${esc(g.deckName)} (${g.mmr})</option>`,
            ).join('')}
          </select>
          <button class="btn" data-action="pc-switch-tab" data-tab="packs">卡包抽卡${ladder.packs > 0 ? ` (${ladder.packs}包)` : dailyReady ? ' (免费可领)' : ''}</button>
          <button class="btn" data-action="pc-switch-tab" data-tab="deck">编辑 ${PITCH_CARDS_DECK_SIZE} 张卡组</button>
        </div>
      </div>`,
      { flush: true },
    )}
  `
}

function renderPacksTab(ladder: PitchCardLadderState, now: number): string {
  const stats = computeCollectionStats(ladder)
  const dailyReady = canClaimDailyPitchCardPacks(ladder, now)
  const today = beijingDayIndex(now)
  const practicePacksToday = ladder.practicePackDay === today ? (ladder.practicePacksToday ?? 0) : 0
  const pulls = ladder.lastPackPulls ?? []

  const epicPct = Math.round(PITCH_CARD_PACK_RATES.epic * 100)
  const rarePct = Math.round(PITCH_CARD_PACK_RATES.rare * 100)
  const commonPct = Math.round(PITCH_CARD_PACK_RATES.common * 100)
  const openAllCount = Math.min(10, ladder.packs)

  let pullsHtml = ''
  if (pulls.length > 0) {
    const epicHit = pulls.filter((p) => p.rarity === 'epic').length
    const rareHit = pulls.filter((p) => p.rarity === 'rare').length
    const commonHit = pulls.filter((p) => p.rarity === 'common').length
    const dustSum = pulls.reduce((s, p) => s + p.dustGained, 0)
    const sortedPulls = [...pulls].sort(
      (a, b) => RARITY_ORDER[b.rarity] - RARITY_ORDER[a.rarity] || Number(b.isNew) - Number(a.isNew),
    )
    pullsHtml = panel(
      `最近开包战果（共 ${pulls.length} 张 · 紫 ${epicHit} / 蓝 ${rareHit} / 白 ${commonHit}${dustSum > 0 ? ` · 溢出 +${dustSum} 牌尘` : ''}）`,
      `<div class="pad">
        <div class="pc-pulls-grid">
          ${sortedPulls
            .map((p) => {
              const def = PITCH_CARDS[p.cardId]
              const badge = p.isNew
                ? '<span class="pc-pull-badge is-new">NEW! 新卡</span>'
                : p.dustGained > 0
                  ? `<span class="pc-pull-badge is-dust">溢出 +${p.dustGained} 牌尘</span>`
                  : '<span class="pc-pull-badge is-dup">收藏 +1</span>'
              return `<div class="pc-pull-card rarity-${p.rarity}">
                <div>
                  <div class="row-between" style="gap:4px">
                    ${renderRarityBadge(p.rarity)}
                    ${badge}
                  </div>
                  <div class="row-between" style="gap:4px;margin-top:6px">
                    <b style="font-size:13px">${esc(def.name)}</b>
                    <span class="pc-cost-badge">${def.cost}</span>
                  </div>
                  <div class="muted" style="font-size:10px;margin:3px 0">${renderCardTypeBadge(def.type, def.pos)}${renderCardStatsLine(def)}</div>
                </div>
                <div style="font-size:11px;line-height:1.35;opacity:.92">${esc(def.desc)}</div>
              </div>`
            })
            .join('')}
        </div>
      </div>`,
      { flush: true },
    )
  } else {
    pullsHtml = panel(
      '开包展示区',
      `<div class="pad">
        <p class="hint">点击上方「单抽（${PITCH_CARDS_PER_PACK} 张）」或「十连抽（${10 * PITCH_CARDS_PER_PACK} 张）」拆开绿茵卡包！新抽到的蓝卡与紫卡会自动进入收藏，前往「卡组构筑」即可替换掉初始白卡。</p>
      </div>`,
      { flush: true },
    )
  }

  return `
    <div class="pc-pack-stage">
      <div class="pc-pack-banner">
        <div style="display:flex;flex-direction:column;gap:8px">
          <div class="pc-chips">
            <b style="font-size:15px">🃏 绿茵标准卡包（每包 ${PITCH_CARDS_PER_PACK} 张）</b>
            <span class="pc-chip">剩余卡包 <b>${ladder.packs}</b> 包</span>
            <span class="pc-chip">累计已拆 <b>${ladder.packsOpened}</b> 包</span>
            <span class="pc-chip">牌尘 <b>${ladder.dust}</b></span>
          </div>
          <div class="pc-pack-rates">
            <span>单张公示概率：</span>
            <span class="pc-rarity-badge rarity-epic">紫卡 ${epicPct}%</span>
            <span class="pc-rarity-badge rarity-rare">蓝卡 ${rarePct}%</span>
            <span class="pc-rarity-badge rarity-common">白卡 ${commonPct}%</span>
            <span class="muted">｜ 收藏 <b>${stats.uniqueOwned}/${stats.totalUnique}</b>（紫 ${stats.epicOwned}/${stats.epicTotal} · 蓝 ${stats.rareOwned}/${stats.rareTotal} · 白 ${stats.commonOwned}/${stats.commonTotal}）</span>
          </div>
        </div>
        <div class="pc-chips">
          <button class="btn ${dailyReady ? 'primary' : ''}" data-action="pc-claim-daily-packs" ${!dailyReady ? 'disabled' : ''}>
            ${dailyReady ? `领取今日免费 ${PITCH_CARDS_DAILY_FREE_PACKS} 包` : `今日免费 ${PITCH_CARDS_DAILY_FREE_PACKS} 包已领`}
          </button>
          <button class="btn ${ladder.packs >= 1 ? 'primary' : ''}" data-action="pc-open-pack" data-count="1" ${ladder.packs < 1 ? 'disabled' : ''}>
            单抽（1 包 · ${PITCH_CARDS_PER_PACK} 张）
          </button>
          ${
            ladder.packs >= 2 && ladder.packs < 10
              ? `<button class="btn primary" data-action="pc-open-pack" data-count="${openAllCount}">连开 ${openAllCount} 包（${openAllCount * PITCH_CARDS_PER_PACK} 张）</button>`
              : ''
          }
          <button class="btn ${ladder.packs >= 10 ? 'primary' : ''}" data-action="pc-open-pack" data-count="10" ${ladder.packs < 10 ? 'disabled' : ''}>
            十连抽（10 包 · ${10 * PITCH_CARDS_PER_PACK} 张）
          </button>
        </div>
      </div>

      ${pullsHtml}

      ${panel(
        '零氪集卡与牌尘合成规则',
        `<div class="pad">
          <ul style="margin:0;padding-left:18px;display:grid;gap:6px;font-size:12px;line-height:1.5">
            <li><b>卡包完全免费获取（绝不消耗俱乐部金币）</b>：每包开出 <b>${PITCH_CARDS_PER_PACK} 张卡</b>（每张独立按 紫 ${epicPct}% / 蓝 ${rarePct}% / 白 ${commonPct}% 抽取）；入场赠送 <b>10 包</b>；每日免费领 <b>${PITCH_CARDS_DAILY_FREE_PACKS} 包</b>（北京时间 00:00 刷新）；正式天梯每场 <b>胜 +2 包 / 完赛负 +1 包</b>，段位晋升再赠 <b>3–12 包</b>；练习桌每日胜场前 <b>${PITCH_CARDS_PRACTICE_PACK_DAILY_LIMIT} 场</b>各送 1 包（今日 ${practicePacksToday}/${PITCH_CARDS_PRACTICE_PACK_DAILY_LIMIT}）。</li>
            <li><b>第一批 ${stats.totalUnique} 张卡池 · 三档纯强度阶梯</b>：白卡 ${stats.commonTotal} 张（战力 2–4 / 扑救 2–4）；蓝卡 ${stats.rareTotal} 张（战力 3–5 / 扑救 4–5）；<b>紫卡 ${stats.epicTotal} 张（战力 6–8 / 扑救 6，无任何负面副作用）</b>；白/蓝/紫同名上限均为 <b>2 张</b>。</li>
            <li><b>溢出自动转牌尘 & 定向合成</b>：超过携带上限（2 张）的重复卡自动转为牌尘（白 <b>+${PITCH_CARD_DUST_REFUND.common}</b> / 蓝 <b>+${PITCH_CARD_DUST_REFUND.rare}</b> / 紫 <b>+${PITCH_CARD_DUST_REFUND.epic}</b>），可在「卡组构筑」页定向合成任意未满卡（白 <b>${PITCH_CARD_DUST_CRAFT_COST.common}</b> / 蓝 <b>${PITCH_CARD_DUST_CRAFT_COST.rare}</b> / 紫 <b>${PITCH_CARD_DUST_CRAFT_COST.epic}</b> 牌尘）。</li>
          </ul>
        </div>`,
        { flush: true },
      )}
    </div>
  `
}

function renderDeckBuilder(ladder: PitchCardLadderState): string {
  const draft = ensureDeckDraft(ladder)
  const counts: Partial<Record<PitchCardId, number>> = {}
  for (const id of draft.cards) counts[id] = (counts[id] ?? 0) + 1

  const stats = computeCollectionStats(ladder)

  const filtered = COLLECTIBLE_PITCH_CARDS.filter(
    (c) =>
      (pitchCardsUi.deckFilter === 'all' || c.type === pitchCardsUi.deckFilter) &&
      (pitchCardsUi.rarityFilter === 'all' || c.rarity === pitchCardsUi.rarityFilter) &&
      (!pitchCardsUi.ownedOnly || (ladder.collection[c.id] ?? 0) > 0),
  ).sort((a, b) => {
    const rd = RARITY_ORDER[b.rarity] - RARITY_ORDER[a.rarity]
    if (rd !== 0) return rd
    const oa = (ladder.collection[a.id] ?? 0) > 0 ? 1 : 0
    const ob = (ladder.collection[b.id] ?? 0) > 0 ? 1 : 0
    if (oa !== ob) return ob - oa
    return a.cost - b.cost
  })

  return panel(
    `${PITCH_CARDS_DECK_SIZE} 张标准卡组构筑（当前 ${draft.cards.length}/${PITCH_CARDS_DECK_SIZE} 张 · 收藏 ${stats.uniqueOwned}/${stats.totalUnique} · 牌尘 ${ladder.dust}）`,
    `<div class="pad">
      <div class="pc-chips" style="margin-bottom:10px">
        <button class="btn small primary" data-action="pc-auto-best-deck">✨ 一键最强紫蓝配组</button>
        <span class="muted" style="font-size:12px">按收藏导入流派模板：</span>
        ${STARTER_PITCH_CARD_DECKS.map(
          (p) => `<button class="btn small" data-action="pc-load-preset" data-preset="${p.id}">${esc(p.name)}</button>`,
        ).join('')}
      </div>
      <div class="pc-chips" style="margin-bottom:12px">
        <label style="font-size:12px">卡组名：
          <input id="pc-deck-name-input" type="text" maxlength="20" value="${esc(draft.deckName)}" style="width:150px" />
        </label>
        <label style="font-size:12px">防守 AI 性格：
          <select id="pc-coach-style-select">
            ${(['high_press', 'park_bus', 'balanced'] as PitchCardCoachStyle[])
              .map((s) => `<option value="${s}" ${draft.coachStyle === s ? 'selected' : ''}>${COACH_STYLE_LABELS[s]}</option>`)
              .join('')}
          </select>
        </label>
        <button class="btn primary" data-action="pc-save-deck" ${draft.cards.length !== PITCH_CARDS_DECK_SIZE ? 'disabled' : ''}>保存卡组并同步天梯快照</button>
      </div>
      <div class="pc-chips" style="margin-bottom:10px;justify-content:space-between">
        <div class="pc-chips">
          <div class="seg">
            ${(['all', 'player', 'action', 'shout'] as const)
              .map(
                (f) =>
                  `<button class="${pitchCardsUi.deckFilter === f ? 'active' : ''}" data-action="pc-deck-filter" data-filter="${f}">${
                    f === 'all' ? '全类型' : f === 'player' ? '球员' : f === 'action' ? '动作' : '喊话'
                  }</button>`,
              )
              .join('')}
          </div>
          <button class="btn small ${pitchCardsUi.ownedOnly ? 'primary' : ''}" data-action="pc-toggle-owned-only">
            ${pitchCardsUi.ownedOnly ? `✓ 仅看已拥有 (${filtered.length})` : `显示全部 (${filtered.length}/${stats.totalUnique})`}
          </button>
        </div>
        <div class="seg">
          ${(['all', 'epic', 'rare', 'common'] as const)
            .map(
              (r) =>
                `<button class="${pitchCardsUi.rarityFilter === r ? 'active' : ''}" data-action="pc-rarity-filter" data-rarity="${r}">${
                  r === 'all'
                    ? '全稀有度'
                    : r === 'epic'
                      ? `紫卡 (${stats.epicOwned}/${stats.epicTotal})`
                      : r === 'rare'
                        ? `蓝卡 (${stats.rareOwned}/${stats.rareTotal})`
                        : `白卡 (${stats.commonOwned}/${stats.commonTotal})`
                }</button>`,
            )
            .join('')}
        </div>
      </div>
      <div class="pc-deck-grid">
        ${filtered
          .map((c) => {
            const cnt = counts[c.id] ?? 0
            const max = maxCopiesForCard(c)
            const owned = Math.min(ladder.collection[c.id] ?? 0, max)
            const craftCost = PITCH_CARD_DUST_CRAFT_COST[c.rarity]
            const canCraft = owned < max && ladder.dust >= craftCost
            return `<div class="pc-deck-card rarity-${c.rarity} ${cnt > 0 ? 'in-deck' : ''} ${owned === 0 ? 'is-unowned' : ''}">
              <div>
                <div class="row-between" style="gap:4px">
                  <span class="pc-chips" style="gap:5px">
                    ${renderRarityBadge(c.rarity)}
                    <b>${esc(c.name)}</b>
                  </span>
                  <span class="pc-cost-badge">${c.cost}</span>
                </div>
                <div class="muted" style="font-size:11px;margin:3px 0">${renderCardTypeBadge(c.type, c.pos)}${renderCardStatsLine(c)}</div>
                <div style="font-size:11px;opacity:.9">${esc(c.desc)}</div>
              </div>
              <div class="row-between" style="gap:6px;flex-wrap:wrap">
                <span class="muted" style="font-size:11px">拥有 <b>${owned}/${max}</b> · 编入 <b>${cnt}/${owned}</b></span>
                <div class="pc-chips" style="gap:4px">
                  ${
                    owned < max
                      ? `<button class="btn small" data-action="pc-craft-card" data-card="${c.id}" ${!canCraft ? 'disabled' : ''} title="消耗 ${craftCost} 牌尘合成">合成 ${craftCost}尘</button>`
                      : ''
                  }
                  <button class="btn small" data-action="pc-deck-remove" data-card="${c.id}" ${cnt <= 0 ? 'disabled' : ''}>−</button>
                  <button class="btn small" data-action="pc-deck-add" data-card="${c.id}" ${
                    cnt >= owned || draft.cards.length >= PITCH_CARDS_DECK_SIZE ? 'disabled' : ''
                  }>+</button>
                </div>
              </div>
            </div>`
          })
          .join('')}
      </div>
    </div>`,
    { flush: true },
  )
}

function renderRewardsTab(ladder: PitchCardLadderState, isRankedOpen: boolean): string {
  const reached = currentPitchCardTier(ladder)
  const bookUnlocked = isPitchCardBookUnlocked(ladder)
  const done = Boolean(ladder.bookChosen || ladder.bookFallbackClaimed)
  const allOwned = PITCH_CARDS_REWARD_BOOKS.every((id) => hasLegendBook(game, id, 'rainbow'))

  const rows = PITCH_CARDS_TIERS.map(
    (t) => `<tr>
      <td><b>${t.tier} · ${t.rankName}</b></td>
      <td>${esc(t.note)}</td>
      <td>${formatCoinsWan(t.totalCoins)} 金币 + ${t.totalShopPoints} 点券 + 晋级赠 ${t.bonusPacks} 卡包</td>
      <td>${reached === t.tier ? tag('当前最高档', 'gold') : ''}</td>
    </tr>`,
  ).join('')

  const bookCards = PITCH_CARDS_REWARD_BOOKS.map((bookId) => {
    const owned = hasLegendBook(game, bookId, 'rainbow')
    const chosen = ladder.bookChosen === bookId
    const sk = SKILLS[bookId]
    const disabled = !isRankedOpen || !bookUnlocked || done || (!allOwned && owned)
    return `<div class="reward-book-card">
      <div class="reward-book-meta">
        <div class="row-between" style="gap:8px">${bookTitle(legendBookLabel({ id: bookId, tier: 'rainbow' }), 'rainbow')} ${
          chosen
            ? tag('已领取', 'gold')
            : allOwned
              ? tag(`全拥有 · 折算 +${PITCH_CARDS_DUPLICATE_FALLBACK_POINTS} 点券`, 'good')
              : owned
                ? tag('已拥有彩档', '')
                : tag('二选一彩书', 'gold')
        }</div>
        ${sk?.desc ? `<small class="muted">${esc(sk.desc)}</small>` : ''}
        ${skillEffectText(bookId, 'rainbow') ? `<small class="muted">${esc(skillEffectText(bookId, 'rainbow'))}</small>` : ''}
      </div>
      <button class="btn ${!disabled ? 'primary' : 'small'}" data-action="pc-claim-book" data-book="${bookId}" ${
        disabled ? 'disabled' : ''
      }>${
        chosen
          ? '已领取'
          : done
            ? '已领完'
            : allOwned
              ? `领取 +${PITCH_CARDS_DUPLICATE_FALLBACK_POINTS} 点券`
              : owned
                ? '已拥有'
                : bookUnlocked
                  ? '领取此彩书'
                  : '未达解锁门槛'
      }</button>
    </div>`
  }).join('')

  return `
    ${panel(
      '天梯段位与赛季累计奖励（按最高档自动补发差额）',
      `<div class="pad">
        <p class="hint" style="margin-bottom:10px">已累计到账：<b>${formatCoinsWan(ladder.coinsClaimed)}</b> 金币 · <b>${ladder.shopPointsClaimed}</b> 商店点券。${
          isRankedOpen ? '' : `（当前处于 S${game.season.index}，正式天梯经济与彩书奖励将于 S${PITCH_CARDS_MIN_SEASON} 开放）`
        }</p>
        <table class="tbl">
          <thead><tr><th>档位</th><th>达成条件</th><th>累计基础奖励与卡包</th><th>状态</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`,
      { flush: true },
    )}
    ${panel(
      '本季主题彩书二选一（白金主帅 1450 分，或黄金牌师且胜满 12 场解锁）',
      `<div class="pad" style="display:grid;gap:10px">${bookCards}</div>`,
      { flush: true },
    )}
  `
}

export function renderPitchCardsScreen(opts?: { showBackToEvents?: boolean }): string {
  const now = isOnlineMode() ? serverNow() : Date.now()
  const ladder = ensurePitchCards(game, now)
  const isRankedOpen = featuredEventForSeason(game.season.index) === 'pitch_cards'
  const dailyReady = canClaimDailyPitchCardPacks(ladder, now)

  const body =
    pitchCardsUi.tab === 'packs'
      ? renderPacksTab(ladder, now)
      : pitchCardsUi.tab === 'deck'
        ? renderDeckBuilder(ladder)
        : pitchCardsUi.tab === 'rewards'
          ? renderRewardsTab(ladder, isRankedOpen)
          : ladder.activeMatch
            ? renderActiveMatchBoard(ladder.activeMatch)
            : renderLobby(ladder, isRankedOpen, now)

  const packsTabLabel =
    ladder.packs > 0 ? `卡包抽卡 (${ladder.packs})` : dailyReady ? '卡包抽卡 · 免费' : '卡包抽卡'

  return `
    <div class="pc-shell">
      <div class="pc-hero">
        <div class="pc-hero-meta">
          ${tag(isRankedOpen ? `S${game.season.index} 正式天梯` : 'TCG 练习桌预览', isRankedOpen ? 'gold' : 'good')}
          <span class="pc-hero-title">⚽ 绿茵牌局 · 异步卡牌天梯</span>
          <span class="muted" style="font-size:12px">段位 <b>${pitchCardRankLabel(ladder.mmr)}</b> (${ladder.mmr}) · 卡包 <b>${ladder.packs}</b> · 牌尘 <b>${ladder.dust}</b></span>
        </div>
        <div class="pc-tabs">
          <div class="seg">
            <button class="${pitchCardsUi.tab === 'play' ? 'active' : ''}" data-action="pc-switch-tab" data-tab="play">对战牌桌</button>
            <button class="${pitchCardsUi.tab === 'packs' ? 'active' : ''}" data-action="pc-switch-tab" data-tab="packs">${packsTabLabel}</button>
            <button class="${pitchCardsUi.tab === 'deck' ? 'active' : ''}" data-action="pc-switch-tab" data-tab="deck">卡组构筑</button>
            <button class="${pitchCardsUi.tab === 'rewards' ? 'active' : ''}" data-action="pc-switch-tab" data-tab="rewards">段位奖励</button>
          </div>
          ${opts?.showBackToEvents ? '<button class="btn small" data-action="pc-close-practice">返回当前活动</button>' : ''}
        </div>
      </div>
      ${body}
    </div>
  `
}

type OfflineCommitFn = <T extends { ok: boolean; error?: string }>(fn: () => T) => T | { ok: false; error: string }

async function dispatchPitchCardsAction(
  body: SeasonEventActionBody,
  commitOffline: OfflineCommitFn,
): Promise<{ ok: boolean; error?: string }> {
  if (isOnlineMode()) {
    await seasonEventActionOnline(body)
    return { ok: true }
  }
  const r = commitOffline(() => applySeasonEventAction(game, body, Date.now()))
  if (!r.ok) return { ok: false, error: r.error }
  return { ok: true }
}

export async function handlePitchCardsUiAction(
  action: string,
  el: HTMLElement,
  commitOffline: OfflineCommitFn,
): Promise<boolean> {
  if (!action.startsWith('pc-')) return false
  const now = isOnlineMode() ? serverNow() : Date.now()
  const ladder = ensurePitchCards(game, now)

  if (action === 'pc-switch-tab') {
    const tab = el.dataset.tab as PitchCardsTab | undefined
    if (tab === 'play' || tab === 'packs' || tab === 'deck' || tab === 'rewards') {
      pitchCardsUi.tab = tab
      resetPlaySelection()
    }
    return true
  }
  if (action === 'pc-close-practice') {
    ui.pitchCardsPracticeOpen = false
    resetPlaySelection()
    return true
  }
  if (action === 'pc-cancel-select') {
    resetPlaySelection()
    return true
  }
  if (action === 'pc-deck-filter') {
    const f = el.dataset.filter as 'all' | PitchCardType | undefined
    if (f) pitchCardsUi.deckFilter = f
    return true
  }
  if (action === 'pc-rarity-filter') {
    const r = el.dataset.rarity as 'all' | PitchCardRarity | undefined
    if (r) pitchCardsUi.rarityFilter = r
    return true
  }
  if (action === 'pc-toggle-owned-only') {
    pitchCardsUi.ownedOnly = !pitchCardsUi.ownedOnly
    return true
  }
  if (action === 'pc-claim-daily-packs') {
    try {
      const res = await dispatchPitchCardsAction({ action: 'pitch_cards_claim_daily_packs' }, commitOffline)
      ui.notice = res.ok
        ? `成功领取今日免费 ${PITCH_CARDS_DAILY_FREE_PACKS} 包绿茵卡包（共 ${PITCH_CARDS_DAILY_FREE_PACKS * PITCH_CARDS_PER_PACK} 张）！`
        : (res.error ?? '领取失败')
    } catch (err) {
      ui.notice = err instanceof Error ? err.message : '领取失败'
    }
    return true
  }
  if (action === 'pc-open-pack') {
    const raw = Number(el.dataset.count ?? 1)
    const count = Number.isInteger(raw) ? Math.max(1, Math.min(10, raw)) : 1
    try {
      const res = await dispatchPitchCardsAction({ action: 'pitch_cards_open_pack', count }, commitOffline)
      if (!res.ok) {
        ui.notice = res.error ?? '开包失败'
      } else {
        const latest = ensurePitchCards(game, isOnlineMode() ? serverNow() : Date.now())
        const pulls = latest.lastPackPulls ?? []
        const epics = pulls.filter((p) => p.rarity === 'epic').length
        const rares = pulls.filter((p) => p.rarity === 'rare').length
        const commons = pulls.filter((p) => p.rarity === 'common').length
        const dust = pulls.reduce((s, p) => s + p.dustGained, 0)
        ui.notice = `开启 ${count} 包（共 ${pulls.length} 张）：紫卡 ${epics} / 蓝卡 ${rares} / 白卡 ${commons}${dust > 0 ? `（溢出 +${dust} 牌尘）` : ''}`
      }
    } catch (err) {
      ui.notice = err instanceof Error ? err.message : '开包失败'
    }
    return true
  }
  if (action === 'pc-craft-card') {
    const cardId = el.dataset.card as PitchCardId | undefined
    if (!cardId || !(cardId in PITCH_CARDS)) return true
    const def = PITCH_CARDS[cardId]
    try {
      const res = await dispatchPitchCardsAction({ action: 'pitch_cards_craft_card', cardId }, commitOffline)
      ui.notice = res.ok
        ? `成功合成「${def.name}」（消耗 ${PITCH_CARD_DUST_CRAFT_COST[def.rarity]} 牌尘），现可编入卡组！`
        : (res.error ?? '合成失败')
    } catch (err) {
      ui.notice = err instanceof Error ? err.message : '合成失败'
    }
    return true
  }
  if (action === 'pc-auto-best-deck') {
    const best = buildOwnedDeckFromCollection(ladder.collection)
    pitchCardsUi.deckDraft = best
    if (pitchCardsUi.deckNameDraft === null) pitchCardsUi.deckNameDraft = ladder.deckName
    if (!pitchCardsUi.coachStyleDraft) pitchCardsUi.coachStyleDraft = ladder.coachStyle
    const epicCnt = best.filter((id) => PITCH_CARDS[id].rarity === 'epic').length
    const rareCnt = best.filter((id) => PITCH_CARDS[id].rarity === 'rare').length
    ui.notice = `已按当前收藏一键配出最强 ${PITCH_CARDS_DECK_SIZE} 张卡组（含 ${epicCnt} 张紫卡、${rareCnt} 张蓝卡），点击保存生效。`
    return true
  }
  if (action === 'pc-load-preset') {
    const preset = STARTER_PITCH_CARD_DECKS.find((p) => p.id === el.dataset.preset)
    if (preset) {
      const built = buildOwnedDeckFromCollection(ladder.collection, preset.cards)
      const targetCounts: Partial<Record<PitchCardId, number>> = {}
      for (const id of preset.cards) targetCounts[id] = (targetCounts[id] ?? 0) + 1
      let matched = 0
      const seen: Partial<Record<PitchCardId, number>> = {}
      for (const id of built) {
        const cur = (seen[id] ?? 0) + 1
        seen[id] = cur
        if (cur <= (targetCounts[id] ?? 0)) matched++
      }
      pitchCardsUi.deckDraft = built
      pitchCardsUi.deckNameDraft = preset.name
      pitchCardsUi.coachStyleDraft = preset.coachStyle
      ui.notice =
        matched === PITCH_CARDS_DECK_SIZE
          ? `已完整载入「${preset.name}」全部 ${PITCH_CARDS_DECK_SIZE} 张卡，点击保存生效。`
          : `已按你的收藏载入「${preset.name}」（匹配 ${matched}/${PITCH_CARDS_DECK_SIZE} 张目标牌，其余自动由已拥有强卡补齐），点击保存生效。`
    }
    return true
  }
  if (action === 'pc-deck-add' || action === 'pc-deck-remove') {
    const draft = ensureDeckDraft(ladder)
    const id = el.dataset.card as PitchCardId | undefined
    if (!id || !(id in PITCH_CARDS)) return true
    if (action === 'pc-deck-add') {
      const def = PITCH_CARDS[id]
      const owned = Math.min(ladder.collection[id] ?? 0, maxCopiesForCard(def))
      const cur = draft.cards.filter((x) => x === id).length
      if (cur < owned && draft.cards.length < PITCH_CARDS_DECK_SIZE) draft.cards.push(id)
    } else {
      const idx = draft.cards.lastIndexOf(id)
      if (idx !== -1) draft.cards.splice(idx, 1)
    }
    return true
  }
  if (action === 'pc-save-deck') {
    const draft = ensureDeckDraft(ladder)
    const nameInput = document.querySelector<HTMLInputElement>('#pc-deck-name-input')
    const styleSelect = document.querySelector<HTMLSelectElement>('#pc-coach-style-select')
    const deckName = (nameInput?.value ?? draft.deckName).trim() || draft.deckName
    const coachStyle = (styleSelect?.value ?? draft.coachStyle) as PitchCardCoachStyle
    pitchCardsUi.deckNameDraft = deckName
    pitchCardsUi.coachStyleDraft = coachStyle
    try {
      const res = await dispatchPitchCardsAction(
        { action: 'pitch_cards_save_deck', deckName, coachStyle, cards: [...draft.cards] },
        commitOffline,
      )
      if (res.ok) {
        const latest = ensurePitchCards(game, isOnlineMode() ? serverNow() : Date.now())
        pitchCardsUi.deckDraft = [...latest.deck]
      }
      ui.notice = res.ok ? `卡组「${deckName}」已保存并同步为天梯防守快照！` : (res.error ?? '保存失败')
    } catch (err) {
      ui.notice = err instanceof Error ? err.message : '保存失败'
    }
    return true
  }
  if (action === 'pc-start-match') {
    const mode = el.dataset.mode === 'ranked' ? 'ranked' : 'practice'
    const oppSel = document.querySelector<HTMLSelectElement>('#pc-practice-opp-select')
    const preferredOpponentId = mode === 'practice' ? (oppSel?.value || pitchCardsUi.practiceOpponentId || undefined) : undefined
    if (oppSel) pitchCardsUi.practiceOpponentId = oppSel.value
    try {
      const res = await dispatchPitchCardsAction(
        { action: 'pitch_cards_start', mode, preferredOpponentId },
        commitOffline,
      )
      if (!res.ok) ui.notice = res.error ?? '开局失败'
      else {
        resetPlaySelection()
        pitchCardsUi.tab = 'play'
      }
    } catch (err) {
      ui.notice = err instanceof Error ? err.message : '开局失败'
    }
    return true
  }
  if (action === 'pc-forfeit') {
    try {
      const res = await dispatchPitchCardsAction({ action: 'pitch_cards_forfeit' }, commitOffline)
      ui.notice = res.ok ? '已认输并结算本局。' : (res.error ?? '操作失败')
      resetPlaySelection()
    } catch (err) {
      ui.notice = err instanceof Error ? err.message : '操作失败'
    }
    return true
  }
  if (action === 'pc-claim-book') {
    const bookId = el.dataset.book as SkillBookId | undefined
    try {
      const res = await dispatchPitchCardsAction({ action: 'pitch_cards_claim_book', bookId }, commitOffline)
      ui.notice = res.ok ? '绿茵牌局彩书奖励已成功领取！' : (res.error ?? '领取失败')
    } catch (err) {
      ui.notice = err instanceof Error ? err.message : '领取失败'
    }
    return true
  }

  // ===== 对局内动作 =====
  const sendMove = async (move: PitchCardMove) => {
    try {
      const res = await dispatchPitchCardsAction({ action: 'pitch_cards_move', move }, commitOffline)
      if (!res.ok) ui.notice = res.error ?? '无法执行此操作'
      else resetPlaySelection()
    } catch (err) {
      ui.notice = err instanceof Error ? err.message : '操作失败'
    }
  }

  if (action === 'pc-base-advance') { await sendMove({ type: 'base_advance' }); return true }
  if (action === 'pc-base-shot') { await sendMove({ type: 'base_shot' }); return true }
  if (action === 'pc-base-steal') { await sendMove({ type: 'base_steal' }); return true }
  if (action === 'pc-end-turn') { await sendMove({ type: 'end_turn' }); return true }

  if (action === 'pc-card-click') {
    const idx = Number(el.dataset.index)
    const match = ladder.activeMatch
    if (!match || !Number.isInteger(idx) || idx < 0 || idx >= match.sides[0].hand.length) return true
    const card = PITCH_CARDS[match.sides[0].hand[idx]]
    if (card.type === 'player' && card.pos !== 'GK') {
      pitchCardsUi.selectedHandIndex = pitchCardsUi.selectedHandIndex === idx ? null : idx
      pitchCardsUi.subPendingZone = null
      return true
    }
    await sendMove({ type: 'play_card', handIndex: idx })
    return true
  }

  if (action === 'pc-deploy-zone') {
    const z = Number(el.dataset.zone) as PitchCardZone
    const match = ladder.activeMatch
    if (!match || pitchCardsUi.selectedHandIndex === null) return true
    const me = match.sides[0]
    const zoneFull = me.zones[z].length >= PITCH_CARDS_MAX_ZONE_PLAYERS
    const boardFull = totalBoardOutfield(me) >= PITCH_CARDS_MAX_BOARD_PLAYERS
    if (zoneFull || boardFull) {
      pitchCardsUi.subPendingZone = z
      return true
    }
    await sendMove({ type: 'play_card', handIndex: pitchCardsUi.selectedHandIndex, zone: z })
    return true
  }

  if (action === 'pc-sub-victim') {
    const vZ = Number(el.dataset.zone) as PitchCardZone
    const vUid = Number(el.dataset.uid)
    if (pitchCardsUi.selectedHandIndex === null || pitchCardsUi.subPendingZone === null) return true
    await sendMove({
      type: 'play_card',
      handIndex: pitchCardsUi.selectedHandIndex,
      zone: pitchCardsUi.subPendingZone,
      subVictimZone: vZ,
      subVictimUid: vUid,
    })
    return true
  }

  return false
}
