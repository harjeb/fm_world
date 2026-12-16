import '../pitch-cards.css'
import { foilCard } from '../pitch-card-art.ts'
import { renderPitchArena } from '../pitch-card-arena.ts'
import { planDeployment } from '../pitch-card-deployment.ts'
import { captureTackle, showOpponentPlays, showOurTackle } from '../pitch-card-plays.ts'
import { advanceLesson, createLesson, lessonSteps, type PitchCardLesson } from '../pitch-card-tutorial.ts'
import type { SkillBookId } from '../../game/types.ts'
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
  effectiveCardCost,
  getDailyMatchPacksEarned,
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
  PITCH_CARDS_MATCH_PACK_DAILY_LIMIT,
  PITCH_CARDS_MAX_BOARD_PLAYERS,
  PITCH_CARDS_MAX_COPIES_NORMAL,
  PITCH_CARDS_MAX_HAND,
  PITCH_CARDS_MAX_ROUNDS,
  PITCH_CARDS_MAX_ZONE_PLAYERS,
  PITCH_CARDS_MIN_SEASON,
  PITCH_CARDS_PER_PACK,
  PITCH_CARDS_REWARD_BOOKS,
  PITCH_CARDS_STARTER_PACKS,
  PITCH_CARDS_TIERS,
  PITCH_CARDS_WIN_GOALS,
  pitchCardRankLabel,
  shooterIgnoresBlockers,
  STARTER_PITCH_CARD_DECKS,
  totalBoardOutfield,
  zoneLabelForPlayer,
  zonePower,
  type PitchCardCoachStyle,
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
  manualDeployment: boolean
  subPendingZone: PitchCardZone | null
  deckFilter: 'all' | PitchCardType
  rarityFilter: 'all' | PitchCardRarity
  deckDraft: PitchCardId[] | null
  deckNameDraft: string | null
  coachStyleDraft: PitchCardCoachStyle | null
  practiceOpponentId: string
} = {
  tab: 'play',
  selectedHandIndex: null,
  manualDeployment: false,
  subPendingZone: null,
  deckFilter: 'all',
  rarityFilter: 'all',
  deckDraft: null,
  deckNameDraft: null,
  coachStyleDraft: null,
  practiceOpponentId: '',
}

const RARITY_ORDER: Record<PitchCardRarity, number> = { epic: 3, rare: 2, common: 1 }
let lesson: PitchCardLesson | null = null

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

const rulesButton = '<button type="button" class="btn small pc-rules-button" data-action="pc-rules" aria-haspopup="dialog">玩法说明</button>'

function showPitchCardRules(): void {
  const dialog = document.createElement('dialog')
  dialog.className = 'pc-rules'
  dialog.setAttribute('aria-labelledby', 'pc-rules-title')
  dialog.innerHTML = `
    <form method="dialog">
      <h2 id="pc-rules-title">绿茵牌局 · 玩法说明</h2>
      <button class="btn small" autofocus>关闭</button>
    </form>
    <div class="pc-rules-body">
      <h3>先入 ${PITCH_CARDS_WIN_GOALS} 球就赢。每次行动，先看球在哪。</h3>
      <p>球场上方是对手，下方是你。金色边框标出球所在的区域。看足球旁的文字，判断该抢球还是进攻。</p>
      <dl>
        <dt>对手持球</dt><dd>在有球的区域部署球员。战力比对手高时，点「基础逼抢」夺回球权。</dd>
        <dt>我方持球</dt><dd>点「基础推进」，战力更高就能把球向右送一区。<b>球员不会跟着球走</b>，记得提前在下一站放人。</dd>
        <dt>球到敌方后场</dt><dd>有我方球员接应，就能点「基础射门」。射门威力必须高于对方防线，平手也会被扑出。</dd>
      </dl>
      <p class="pc-rules-example"><b>第一回合怎么打？</b><br>如果你先手，手里有 1 费中场和 1 费前锋，依次点这两张牌就能自动落位，再点「结束回合」。下回合如果球被抢走，先逼抢，再推进、射门。打平时先补人或用牌加成。</p>
      <details>
        <summary>AP 是什么？为什么按钮是灰色的？</summary>
        <p>AP 是本回合能用的行动点。牌左上角是费用。基础逼抢、推进、射门各花 1 AP，每种每回合限一次。结束回合后轮到对手，下次行动时补充 AP 并抽 1 张牌，手牌上限 ${PITCH_CARDS_MAX_HAND} 张。</p>
        <p>先手首回合只有 2 AP，不能把球推进敌方后场，也不能射门。其他回合若按钮仍是灰色，检查球权、剩余 AP、该动作是否用过，以及球所在区域有没有能行动的己方球员。</p>
      </details>
      <details>
        <summary>三种卡牌怎么出？颜色代表什么？</summary>
        <p><b>青绿 · 球员</b>　默认点牌自动落位：后卫去己方后场，中场去中场，前锋去敌方后场。门将点出就会替换当前门将。</p>
        <p><b>跨区补位</b>　切到「手动选区」，点牌后再点区域。比如中场缺人，可以派前锋去中场逼抢。跨区不额外消耗 AP，也不扣战力，但后卫只有在己方后场才能提供门线协防。</p>
        <p><b>金色 · 动作</b>　满足牌面条件时点击使用。例如「二过一渗透」能加强推进，部分射门牌能从中场起脚。</p>
        <p><b>砖红 · 喊话</b>　点击直接生效，例如「场边鼓励」能提高本回合战力和射门威力。白、蓝、紫色外框分别代表普通、稀有、史诗。</p>
      </details>
      <details>
        <summary>头像上的数字、圆点和图标怎么看？</summary>
        <p>头像右下角是战力，下面的圆点是体能。参与推进、逼抢或射门会消耗体能，耗尽就离场。护盾能抵消下一次体能消耗，锁标记表示球员暂时不能行动，也不计入区域战力。</p>
        <p>每方每区最多 ${PITCH_CARDS_MAX_ZONE_PLAYERS} 名外场球员，全场最多 ${PITCH_CARDS_MAX_BOARD_PLAYERS} 名。满员时不会自动换人，点黄框中的己方球员确认换下，或取消选择。</p>
      </details>
      <details>
        <summary>进球后谁开球？平局或没牌了怎么办？</summary>
        <p>丢球方在中场重新拿球。打满 ${PITCH_CARDS_MAX_ROUNDS} 回合，比分领先者获胜；打平则进入加时，双方防线逐回合降低，下一球决胜。</p>
        <p>牌库空了但还有手牌，可以继续打；回合结束时会弃一张牌，场上球员也会消耗体能。轮到你时，若牌库和手牌都空了，就会判负。</p>
      </details>
      <details>
        <summary>从哪里开始练习？怎样换卡？</summary>
        <p>在「对战牌桌」点「开始新手教学」，跟着金色描边练习进球。也可以用初始卡组开自由练习，熟悉后再打正式天梯。</p>
        <p>「卡包抽卡」可以领包、开包或用牌尘合成首张卡。「卡组构筑」只显示已拥有的卡，先点 − 移出旧卡，再点 + 加入新卡。凑齐 ${PITCH_CARDS_DECK_SIZE} 张后保存，同名卡最多放 ${PITCH_CARDS_MAX_COPIES_NORMAL} 张。</p>
      </details>
    </div>`
  dialog.addEventListener('keydown', event => event.stopPropagation())
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close() })
  dialog.addEventListener('close', () => dialog.remove(), { once: true })
  document.body.append(dialog)
  dialog.showModal()
}

function renderLessonPrompt(training: PitchCardLesson): string {
  const step = lessonSteps[training.step]
  return `<div class="pc-coach" aria-live="polite" aria-atomic="true">
    <div class="pc-coach-copy">
      <b>${step ? `第 ${training.step + 1} / ${lessonSteps.length} 步 · ${step.title}` : '教学完成 · 你打进了第一球！'}</b>
      <span>${step ? step.hint : `正式对局先入 ${PITCH_CARDS_WIN_GOALS} 球直接获胜。进球后对方在中场开球。记住：没球先逼抢，有球就推进，前场留人射门。`}</span>
      <progress aria-label="教学进度" value="${training.step}" max="${lessonSteps.length}"></progress>
    </div>
    <div class="pc-chips">
      ${step ? '' : '<button class="btn small" data-action="pc-lesson-start">再练一次</button>'}
      <button class="btn small ${step ? '' : 'primary'}" data-action="pc-lesson-exit">${step ? '退出教学' : '返回牌桌'}</button>
    </div>
  </div>`
}

function renderActiveMatchBoard(match: PitchCardMatchState, training?: PitchCardLesson): string {
  const me = match.sides[0]
  const opp = match.sides[1]
  const myTurn = !match.ended && match.activeSide === 0
  const step = training && lessonSteps[training.step]
  const selectedIndex = training ? null : pitchCardsUi.selectedHandIndex
  const subPendingZone = training ? null : pitchCardsUi.subPendingZone
  const selectedCard = selectedIndex !== null && me.hand[selectedIndex] ? PITCH_CARDS[me.hand[selectedIndex]] : null
  const selectingOutfield = Boolean(selectedCard && selectedCard.type === 'player' && selectedCard.pos !== 'GK')
  const lessonAction = `data-action="pc-lesson-next" data-step="${training?.step}"`
  function control(action: string, enabled: boolean, target: boolean): string {
    if (training) return target && enabled ? lessonAction : 'disabled'
    return `data-action="${action}" ${enabled ? '' : 'disabled'}`
  }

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
    : subPendingZone !== null
      ? '区域或全场人数已满：请点击球场上带黄框的己方球员将其换下。'
      : selectingOutfield
        ? `请点击【己方后场 / 中场 / 敌方后场】部署 ${selectedCard!.name}。`
        : isT1NoShot(match, 0)
          ? '先手第 1 回合（2 AP）：可铺球员或喊话，本回合暂禁攻入敌方禁区射门。'
          : match.ballOwner === 0
            ? `我方在【${zoneLabelForPlayer(match.ballZone)}】控球：推进到敌方后场（或中场远射）即可破门，先入 ${PITCH_CARDS_WIN_GOALS} 球胜！`
            : `对手在【${zoneLabelForPlayer(match.ballZone)}】控球：可在球区逼抢夺权，或在己方后场补后卫、升级门将。`

  const handHtml = me.hand
    .map((id, idx) => {
      const c = PITCH_CARDS[id]
      const cost = effectiveCardCost(c, me)
      const selected = selectedIndex === idx
      return `<button type="button" class="pc-hand-card ${selected ? 'is-selected' : ''}" data-card-tilt
        ${control('pc-card-click', myTurn, step?.target === 'hand' && idx === 0)} data-index="${idx}" aria-pressed="${selected}">
        ${foilCard(c, cost)}
      </button>`
    })
    .join('')

  return `
    <div class="pc-board-layout">
      ${renderPitchArena(match, {
        deploying: myTurn && selectingOutfield && subPendingZone === null && !training,
        subZone: subPendingZone,
      })}
      <div class="pc-board-main">
        ${training ? renderLessonPrompt(training) : `<div class="pc-prompt">
          <span>${esc(promptText)}</span>
          ${
            pitchCardsUi.selectedHandIndex !== null || pitchCardsUi.subPendingZone !== null
              ? '<button class="btn small" data-action="pc-cancel-select">取消选择</button>'
              : '<button class="btn small" data-action="pc-lesson-start">新手教学</button>'
          }
        </div>`}

        <div class="pc-status-row is-me">
          <div class="pc-chips">
            <span class="pc-energy">AP <b>${me.ap}/${me.maxAp}</b><i aria-hidden="true">${Array.from(
              { length: Math.max(me.ap, me.maxAp) }, (_, i) => `<em class="${i < me.ap ? 'on' : ''}"></em>`,
            ).join('')}</i></span>
            <span class="pc-secondary">牌库 ${me.deck.length} · 弃牌 ${me.discard.length}</span>
            <span>外场 ${totalBoardOutfield(me)}/${PITCH_CARDS_MAX_BOARD_PLAYERS}</span>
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
                ? `<button class="btn small" ${control('pc-base-advance', canBaseAdv, step?.target === 'base_advance')}>${esc(baseAdvText)}</button>`
                : match.ballOwner === 0 && match.ballZone === 2
                  ? `<button class="btn small" ${control('pc-base-shot', canBaseShot, step?.target === 'base_shot')}>${esc(baseShotText)}</button>`
                  : `<button class="btn small" ${control('pc-base-steal', canBaseSteal, step?.target === 'base_steal')}>${esc(baseStealText)}</button>`
            }
          </div>
          <div class="pc-chips">
            ${
              match.ended
                ? `<button class="btn primary" data-action="pc-start-match" data-mode="${match.mode}">再来一局</button>`
                : `${training ? '' : '<button class="btn small" data-action="pc-forfeit">认输</button>'}
                   <button class="btn primary" ${control('pc-end-turn', myTurn, step?.target === 'end_turn')}>结束回合</button>`
            }
          </div>
        </div>

        <div>
          <div class="row-between" style="margin-bottom:4px;flex-wrap:wrap;gap:6px">
            <small class="muted">我方手牌（${me.hand.length}/${PITCH_CARDS_MAX_HAND}）</small>
            ${training || match.ended ? '' : `<div class="seg" role="group" aria-label="球员部署方式">
              <button class="${pitchCardsUi.manualDeployment ? '' : 'active'}" aria-pressed="${!pitchCardsUi.manualDeployment}" data-action="pc-deploy-mode" data-mode="auto">自动落位</button>
              <button class="${pitchCardsUi.manualDeployment ? 'active' : ''}" aria-pressed="${pitchCardsUi.manualDeployment}" data-action="pc-deploy-mode" data-mode="manual">手动选区</button>
            </div>`}
            <small class="muted">先入 ${PITCH_CARDS_WIN_GOALS} 球直接胜 ｜ 牌库与手牌耗尽判负</small>
          </div>
          <div class="pc-hand-grid">${handHtml || '<span class="muted">当前无手牌</span>'}</div>
        </div>
      </div>

      <aside class="pc-log-box">
        <b>实战战报</b>
        ${match.logs.slice(0, 35).map(l => `<div class="pc-log-row kind-${l.kind}">
          <span>R${l.round}</span><div>${esc(l.text)}</div>
        </div>`).join('')}
      </aside>
    </div>
  `
}

function renderLobby(ladder: PitchCardLadderState, isRankedOpen: boolean, now: number): string {
  const tier = currentPitchCardTier(ladder)
  const defTotal = ladder.defenseReport.wins + ladder.defenseReport.losses
  const defRate = defTotal > 0 ? `${Math.round((ladder.defenseReport.wins / defTotal) * 100)}%` : '暂无防守记录'
  const preview = ladder.deck.map(id => PITCH_CARDS[id])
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
    <div class="pc-coach">
      <div class="pc-coach-copy">
        <b>第一次玩？跟着教练进一球</b>
        <span>从放下第一张球员卡，到抢球、推进、射门。用教学卡组练习，不计战绩。</span>
      </div>
      <button class="btn primary" data-action="pc-lesson-start">开始新手教学</button>
    </div>
    <div class="pc-lobby">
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
          <b>先入 ${PITCH_CARDS_WIN_GOALS} 球直接获胜。</b> 初始卡组就能玩，推荐先开自由练习，熟悉后再打天梯。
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
    <div class="pc-samples" aria-label="卡组预览">
      ${(['action', 'player', 'shout'] as const).map(type => preview.find(c => c.type === type))
        .map((c, i) => c ?? preview[i]).filter(Boolean)
        .map(c => `<div data-card-tilt>${foilCard(c)}</div>`).join('')}
    </div>
    </div>
  `
}

function craftButton(id: PitchCardId, dust: number): string {
  const cost = PITCH_CARD_DUST_CRAFT_COST[PITCH_CARDS[id].rarity]
  return `<button class="btn small" data-action="pc-craft-card" data-card="${id}" ${dust < cost ? 'disabled' : ''} title="消耗 ${cost} 牌尘合成">合成 ${cost}尘</button>`
}

function renderPacksTab(ladder: PitchCardLadderState, now: number): string {
  const stats = computeCollectionStats(ladder)
  const missing = COLLECTIBLE_PITCH_CARDS.filter(c => !(ladder.collection[c.id] ?? 0))
  const dailyReady = canClaimDailyPitchCardPacks(ladder, now)
  const matchPacksToday = getDailyMatchPacksEarned(ladder, now)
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
              return `<div class="pc-pull-card">
                <div data-card-tilt>${foilCard(def)}</div>${badge}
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

      ${missing.length ? `<details class="pad">
        <summary>牌尘合成 · 未获得的卡牌（${missing.length}）</summary>
        <div class="pc-deck-grid">
          ${missing.map(c => `<div class="pc-deck-card">
            <div data-card-tilt>${foilCard(c)}</div>
            ${craftButton(c.id, ladder.dust)}
          </div>`).join('')}
        </div>
      </details>` : ''}

      ${panel(
        '零氪集卡与牌尘合成规则',
        `<div class="pad">
          <ul style="margin:0;padding-left:18px;display:grid;gap:6px;font-size:12px;line-height:1.5">
            <li><b>卡包完全免费获取（绝不消耗俱乐部金币）</b>：每包开出 <b>${PITCH_CARDS_PER_PACK} 张卡</b>（每张独立按 紫 ${epicPct}% / 蓝 ${rarePct}% / 白 ${commonPct}% 抽取）；入场赠送 <b>${PITCH_CARDS_STARTER_PACKS} 包</b>；每日免费领 <b>${PITCH_CARDS_DAILY_FREE_PACKS} 包</b>（北京时间 00:00 刷新）；对局胜场（正式天梯 / 练习桌共享）每日最多领 <b>${PITCH_CARDS_MATCH_PACK_DAILY_LIMIT} 包</b>（每胜 +1 包，今日 ${matchPacksToday}/${PITCH_CARDS_MATCH_PACK_DAILY_LIMIT}，满额后仍照常冲天梯分）；赛季段位 D–S 晋升累计再赠 <b>12 包</b>（1/2/2/3/4）。</li>
            <li><b>第一批 ${stats.totalUnique} 张卡池 · 三档纯强度阶梯</b>：白卡 ${stats.commonTotal} 张（战力 2–4 / 扑救 2–4）；蓝卡 ${stats.rareTotal} 张（战力 3–5 / 扑救 4–5）；<b>紫卡 ${stats.epicTotal} 张（战力 6–8 / 扑救 6，无任何负面副作用）</b>；白/蓝/紫同名上限均为 <b>2 张</b>。</li>
            <li><b>溢出自动转牌尘 & 定向合成</b>：超过携带上限（2 张）的重复卡自动转为牌尘（白 <b>+${PITCH_CARD_DUST_REFUND.common}</b> / 蓝 <b>+${PITCH_CARD_DUST_REFUND.rare}</b> / 紫 <b>+${PITCH_CARD_DUST_REFUND.epic}</b>）。在「卡包抽卡」合成首张，在「卡组构筑」合成第二张（白 <b>${PITCH_CARD_DUST_CRAFT_COST.common}</b> / 蓝 <b>${PITCH_CARD_DUST_CRAFT_COST.rare}</b> / 紫 <b>${PITCH_CARD_DUST_CRAFT_COST.epic}</b> 牌尘）。</li>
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
      (ladder.collection[c.id] ?? 0) > 0 &&
      (pitchCardsUi.deckFilter === 'all' || c.type === pitchCardsUi.deckFilter) &&
      (pitchCardsUi.rarityFilter === 'all' || c.rarity === pitchCardsUi.rarityFilter),
  ).sort((a, b) => RARITY_ORDER[b.rarity] - RARITY_ORDER[a.rarity] || a.cost - b.cost)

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
          <span class="muted">已拥有 · ${filtered.length} 种</span>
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
      ${filtered.length ? '' : '<p class="hint">还没有符合筛选条件的卡牌，可前往「卡包抽卡」抽取或合成。</p>'}
      <div class="pc-deck-grid">
        ${filtered
          .map((c) => {
            const cnt = counts[c.id] ?? 0
            const max = maxCopiesForCard(c)
            const owned = Math.min(ladder.collection[c.id] ?? 0, max)
            return `<div class="pc-deck-card rarity-${c.rarity} ${cnt > 0 ? 'in-deck' : ''}">
              <div data-card-tilt>${foilCard(c)}</div>
              <div class="row-between" style="gap:6px;flex-wrap:wrap">
                <span class="muted" style="font-size:11px">拥有 <b>${owned}/${max}</b> · 编入 <b>${cnt}/${owned}</b></span>
                <div class="pc-chips" style="gap:4px">
                  ${owned < max ? craftButton(c.id, ladder.dust) : ''}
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
  if (lesson) {
    return `<div class="pc-shell pc-training">
      <div class="pc-hero"><b>新手教学 · 打进第一球</b><span class="muted">跟着金色描边操作 · 不计战绩，可随时退出</span>${rulesButton}</div>
      ${renderActiveMatchBoard(lesson.match, lesson)}
    </div>`
  }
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
          <span class="pc-hero-title">绿茵牌局 · 异步卡牌天梯</span>
          ${rulesButton}
          <span class="muted" style="font-size:12px">段位 <b>${pitchCardRankLabel(ladder.mmr)}</b> (${ladder.mmr}) · 卡包 <b>${ladder.packs}</b> · 牌尘 <b>${ladder.dust}</b></span>
        </div>
        <div class="pc-event-tabs">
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
  if (action === 'pc-rules') {
    showPitchCardRules()
    return true
  }
  if (action === 'pc-replay-opponent') {
    const match = lesson?.match ?? game.seasonEvents?.pitchCards?.activeMatch
    if (match) showOpponentPlays(match, { replay: true })
    return true
  }
  document.querySelector('.pc-play-layer')?.replaceChildren()
  if (action === 'pc-lesson-start') {
    lesson = createLesson()
  } else if (action === 'pc-lesson-exit') {
    lesson = null
    return true
  } else if (lesson && action === 'pc-lesson-next') {
    const step = lesson.step
    const tackle = lessonSteps[step]?.target === 'base_steal' ? captureTackle(lesson.match, { type: 'base_steal' }) : undefined
    const error = advanceLesson(lesson, Number(el.dataset.step))
    if (error) ui.notice = error
    else if (step !== lesson.step && tackle) showOurTackle(tackle, lesson.match)
    else if (step !== lesson.step && lessonSteps[step]?.target === 'end_turn') showOpponentPlays(lesson.match)
  }
  if (lesson) {
    requestAnimationFrame(() => {
      const target = document.querySelector<HTMLElement>('.pc-training [data-action="pc-lesson-next"], .pc-training .pc-coach .primary')
      const coach = document.querySelector<HTMLElement>('.pc-training .pc-coach')
      if (!target || !coach) return
      target.focus({ preventScroll: true })
      // Keep both the instruction and its target clear of the fixed navigation.
      const rect = target.getBoundingClientRect()
      const prompt = coach.getBoundingClientRect()
      const margins = getComputedStyle(coach)
      const top = parseFloat(margins.scrollMarginTop)
      const bottom = innerHeight - parseFloat(margins.scrollMarginBottom)
      if (rect.top < top || rect.bottom > bottom || prompt.top < top || prompt.bottom > bottom) {
        const first = rect.top < prompt.top ? target : coach
        first.scrollIntoView({ block: 'start', inline: 'nearest' })
      }
      if (target.matches('.pc-hand-card')) target.parentElement?.scrollTo({ left: 0 })
    })
    return true
  }
  if (action === 'pc-lesson-next') return true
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
  if (action === 'pc-deploy-mode') {
    pitchCardsUi.manualDeployment = el.dataset.mode === 'manual'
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
        const match = game.seasonEvents?.pitchCards?.activeMatch
        if (match) showOpponentPlays(match)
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
      const before = move.type === 'end_turn' && isOnlineMode() ? ladder.activeMatch : undefined
      const tackle = ladder.activeMatch && captureTackle(ladder.activeMatch, move)
      const res = await dispatchPitchCardsAction({ action: 'pitch_cards_move', move }, commitOffline)
      if (!res.ok) ui.notice = res.error ?? '无法执行此操作'
      else {
        resetPlaySelection()
        const match = game.seasonEvents?.pitchCards?.activeMatch
        if (tackle && match) showOurTackle(tackle, match)
        if (move.type === 'end_turn' && match && !(match.ended && match.activeSide === 0)) {
          showOpponentPlays(match, { before })
        }
      }
    } catch (err) {
      ui.notice = err instanceof Error ? err.message : '操作失败'
    }
  }

  if (action === 'pc-base-advance') { await sendMove({ type: 'base_advance' }); return true }
  if (action === 'pc-base-shot') { await sendMove({ type: 'base_shot' }); return true }
  if (action === 'pc-base-steal') { await sendMove({ type: 'base_steal' }); return true }
  if (action === 'pc-end-turn') { await sendMove({ type: 'end_turn' }); return true }

  if (action === 'pc-card-click' || action === 'pc-deploy-zone') {
    const selectingZone = action === 'pc-deploy-zone'
    const idx = selectingZone ? pitchCardsUi.selectedHandIndex : Number(el.dataset.index)
    const match = ladder.activeMatch
    if (!match || idx === null || !Number.isInteger(idx) || idx < 0 || idx >= match.sides[0].hand.length) return true
    const me = match.sides[0]
    const card = PITCH_CARDS[me.hand[idx]]
    const cost = effectiveCardCost(card, me)
    if (cost > me.ap) {
      ui.notice = `AP 不足（需要 ${cost} AP）`
      return true
    }
    if (!selectingZone && pitchCardsUi.selectedHandIndex === idx) {
      resetPlaySelection()
      return true
    }
    const zone = selectingZone ? Number(el.dataset.zone) as PitchCardZone : undefined
    if (zone !== undefined && ![0, 1, 2].includes(zone)) return true
    if (!selectingZone && pitchCardsUi.manualDeployment && card.pos && card.pos !== 'GK') {
      pitchCardsUi.selectedHandIndex = idx
      pitchCardsUi.subPendingZone = null
    } else {
      const move = planDeployment(me, idx, zone)
      if (move.type === 'play_card') {
        await sendMove(move)
        return true
      }
      pitchCardsUi.selectedHandIndex = idx
      pitchCardsUi.subPendingZone = move.zone
    }
    requestAnimationFrame(() => {
      const lanes = document.querySelector('.pc-lanes')
      if (lanes && lanes.getBoundingClientRect().top < 130) lanes.scrollIntoView({ block: 'center' })
    })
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
