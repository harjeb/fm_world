import '../pitch-cards.css'
import { foilCard } from '../pitch-card-art.ts'
import { renderPitchArena } from '../pitch-card-arena.ts'
import { createLesson } from '../pitch-card-tutorial.ts'
import type { SkillBookId } from '../../game/types.ts'
import { SKILLS } from '../../game/data/skills.ts'
import { skillEffectText } from '../../game/data/skill-effects.ts'
import { hasLegendBook, legendBookLabel } from '../../game/legend-books.ts'
import {
  applyPitchCardMove,
  moveStamp,
  buildOwnedDeckFromCollection,
  buildPitchCardLeaderboard,
  canClaimDailyPitchCardPacks,
  COACH_STYLE_LABELS,
  COLLECTIBLE_PITCH_CARDS,
  currentPitchCardTier,
  getDailyMatchPacksEarned,
  isPitchCardBookUnlocked,
  MASTER_GHOST_SNAPSHOTS,
  maxCopiesForCard,
  PITCH_CARD_DUST_CRAFT_COST,
  PITCH_CARD_DUST_REFUND,
  PITCH_CARD_PACK_RATES,
  PITCH_CARDS,
  PITCH_CARDS_BY_RARITY,
  PITCH_CARDS_DAILY_FREE_PACKS,
  PITCH_CARDS_DECK_SIZE,
  PITCH_CARDS_DUPLICATE_FALLBACK_POINTS,
  PITCH_CARDS_MATCH_PACK_DAILY_LIMIT,
  PITCH_CARDS_MIN_SEASON,
  PITCH_CARDS_PER_PACK,
  PITCH_CARDS_REWARD_BOOKS,
  PITCH_CARDS_STARTER_PACKS,
  PITCH_CARDS_TIERS,
  pitchCardRankLabel,
  STARTER_PITCH_CARD_DECKS,
  type PitchCardCoachStyle,
  type PitchCardId,
  type PitchCardLadderState,
  type PitchCardLeaderboardEntry,
  type PitchCardLeaderboardView,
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
import { isOnlineMode, onlineState, pitchCardLeaderboardOnline, seasonEventActionOnline, serverNow } from '../../online.ts'
import { bookTitle, panel, styledClubName, tag } from '../components.ts'
import { esc } from '../format.ts'
import { game, ui } from '../state.ts'

export type PitchCardsTab = 'play' | 'leaderboard' | 'packs' | 'deck' | 'rewards'

export const pitchCardsUi: {
  tab: PitchCardsTab
  selectedHandIndex: number | null
  deckFilter: 'all' | PitchCardType
  rarityFilter: 'all' | PitchCardRarity
  leaderboardFilter: 'all' | 'active'
  deckDraft: PitchCardId[] | null
  deckNameDraft: string | null
  coachStyleDraft: PitchCardCoachStyle | null
  practiceOpponentId: string
} = {
  tab: 'play',
  selectedHandIndex: null,
  deckFilter: 'all',
  rarityFilter: 'all',
  leaderboardFilter: 'all',
  deckDraft: null,
  deckNameDraft: null,
  coachStyleDraft: null,
  practiceOpponentId: '',
}

const LEADERBOARD_TTL_MS = 15_000
const CLUB_TIER_SHORT: Record<string, string> = {
  champions: '冠军',
  division1: '甲级',
  division2: '乙级',
}
let leaderboardCache: PitchCardLeaderboardView | null = null
let leaderboardOwnerId: string | null = null
let leaderboardFetchedAt = 0
let leaderboardLoading = false
let leaderboardError: string | null = null
let leaderboardPending: Promise<PitchCardLeaderboardView | null> | null = null

function currentOnlineLeaderboard(): PitchCardLeaderboardView | null {
  if (!isOnlineMode()) return null
  const ownerId = onlineState.user?.id ?? null
  if (leaderboardOwnerId !== ownerId) return null
  if (leaderboardCache && leaderboardCache.seasonIndex !== game.season.index) return null
  return leaderboardCache
}

export function resetPitchCardsLeaderboardCache(): void {
  leaderboardCache = null
  leaderboardOwnerId = null
  leaderboardFetchedAt = 0
  leaderboardError = null
}

export function shouldPollPitchCardsLeaderboard(): boolean {
  if (!isOnlineMode() || leaderboardLoading) return false
  const ownerId = onlineState.user?.id ?? null
  if (!leaderboardCache || leaderboardOwnerId !== ownerId || leaderboardCache.seasonIndex !== game.season.index) return true
  return Date.now() - leaderboardFetchedAt >= LEADERBOARD_TTL_MS
}

export async function refreshPitchCardsLeaderboard(force = false): Promise<PitchCardLeaderboardView | null> {
  if (!isOnlineMode()) return null
  const ownerId = onlineState.user?.id ?? null
  const now = Date.now()
  if (
    !force
    && leaderboardCache
    && leaderboardOwnerId === ownerId
    && leaderboardCache.seasonIndex === game.season.index
    && now - leaderboardFetchedAt < LEADERBOARD_TTL_MS
  ) {
    return leaderboardCache
  }
  if (leaderboardPending && !force) return leaderboardPending
  leaderboardLoading = true
  leaderboardError = null
  const req = pitchCardLeaderboardOnline()
    .then((view) => {
      leaderboardCache = view
      leaderboardOwnerId = ownerId
      leaderboardFetchedAt = Date.now()
      leaderboardError = null
      return view
    })
    .catch((err) => {
      leaderboardError = err instanceof Error ? err.message : '天梯榜加载失败'
      return leaderboardCache
    })
    .finally(() => {
      leaderboardLoading = false
      if (leaderboardPending === req) leaderboardPending = null
    })
  leaderboardPending = req
  return req
}

const RARITY_ORDER: Record<PitchCardRarity, number> = { epic: 3, rare: 2, common: 1 }
let lesson: PitchCardMatchState | null = null

function resetPlaySelection(): void {
  pitchCardsUi.selectedHandIndex = null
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
      <h3>六回合，赢下两路就赢。</h3>
      <p>左、中、右三路分别比战力。数字左边是你，右边是对手。每路每方最多 4 张，所有牌都能去任意一路。球员、动作、喊话都占一格，翻开后留到终局。</p>
      <h3>① 点一张牌 → ② 选一路 → ③ 同时翻牌</h3>
      <p>第几回合就有几费，费用不累积。选牌后看每路的预估比分，可以连续出牌，也能撤回。预估只算已知牌，对手看不到你的暗牌。没有可出的牌时，3 秒后自动翻牌。倒计时内可撤回，也可点「同时翻牌」立即结算。</p>
      <p>起手 5 张，之后每回合抽 1 张，手牌上限 7。卡面战力是基础值，分路总分包含所有当前效果，最低为 0。</p>
      <h3>看战力旁的效果标签</h3>
      <p>球员、动作、喊话都能放任意一路。看「边路」「中路」选位置；「配合」需要同路队友，「独守」则要自己单放。「反击」适合对手已有两张牌的路线。「抽牌」让你下回合多抽一张，「稳定」只算基础战力。</p>
      <p>每张「压制」牌让对手在这一路的总战力减少 2 点。例如对手在左路放了两张「压制」，我方左路就少 4 点。在左路放一张「保护」，这 4 点就不会被扣。保护不影响其他路线，也不会取消对手自己的加成。</p>
      <h3>只比最后一次翻牌后的战力</h3>
      <p>例如左路 8:7、中路 1:15、右路 6:5，你赢两路，即使总战力低也赢。平路不算胜场，领先路数相同时比总战力，再同分就平局，不加减分也不发胜场包。</p>
      <p>新手直接用初始卡组。自己组牌时选 20 张，每种最多 2 张，记得放几张 1 费牌。练习不影响天梯积分。</p>
    </div>`
  dialog.addEventListener('keydown', event => event.stopPropagation())
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close() })
  dialog.addEventListener('close', () => dialog.remove(), { once: true })
  document.body.append(dialog)
  dialog.showModal()
}

let justFinishedMatchId: string | undefined
let dismissingMatchId: string | undefined

function renderLobby(ladder: PitchCardLadderState, isRankedOpen: boolean, now: number): string {
  const tier = currentPitchCardTier(ladder)
  const defTotal = ladder.defenseReport.wins + ladder.defenseReport.losses
  const defRate = defTotal > 0 ? `${Math.round((ladder.defenseReport.wins / defTotal) * 100)}%` : '暂无防守记录'
  const preview = ladder.deck.map(id => PITCH_CARDS[id])
  const summary = ladder.lastSummary
  const stats = computeCollectionStats(ladder)
  const dailyReady = canClaimDailyPitchCardPacks(ladder, now)
  const lb = currentOnlineLeaderboard()
  const humanDeckCount = lb
    ? lb.entries.filter((e) => !e.isSelf && Boolean(e.deckName)).length
    : 0

  const summaryOppBadge = summary
    ? (summary.opponentIsHuman === true
        ? ` [真人牌组${summary.opponentMmr ? ` · ${summary.opponentMmr}分` : ''}]`
        : summary.opponentIsHuman === false
          ? ` [名帅幽灵${summary.opponentMmr ? ` · ${summary.opponentMmr}分` : ''}]`
          : '')
    : ''
  const summaryHtml = summary
    ? `<div class="pc-prompt" style="margin-bottom:10px">
        <span>上局${summary.mode === 'ranked' ? '天梯' : '练习'}：<b>${summary.reason === 'draw' ? '平局' : summary.won ? '胜利' : '落败'}</b>（${summary.scoreMe}:${summary.scoreOpp} · ${summary.rounds} 回合）vs ${esc(summary.opponentName)}${summaryOppBadge}【${esc(summary.opponentDeckName)}】${
          summary.mode === 'ranked' ? ` · 积分 ${summary.mmrDelta >= 0 ? '+' : ''}${summary.mmrDelta}` : ''
        }${summary.packsAwarded ? ` · 奖励 +${summary.packsAwarded} 卡包` : ''}</span>
      </div>`
    : ''

  const lobbyRankingsHtml = renderLobbyLeaderboardSection(ladder, isRankedOpen, now)

  return `
    ${summaryHtml}
    <div class="pc-coach">
      <div class="pc-coach-copy">
        <b>六回合，赢下两路就赢</b>
        <span>点一张牌，选左、中、右任一路。双方一起翻牌，每路战力高的一方领先。</span>
      </div>
      <button class="btn primary" data-action="pc-lesson-start">开始新手教学</button>
    </div>
    <div class="pc-lobby">
    ${panel(
      '三路争夺 · 20 张卡组',
      `<div class="pad">
        <div class="pc-chips" style="margin-bottom:12px">
          ${tag(`当前段位 · ${pitchCardRankLabel(ladder.mmr)}`, 'gold')}
          ${lb && lb.myRank ? `<span class="pc-chip">全服排名 <b>#${lb.myRank} / ${lb.totalPlayers}</b></span>` : ''}
          <span class="pc-chip">天梯分 <b>${ladder.mmr}</b>（最高 ${ladder.peakMmr}）</span>
          <span class="pc-chip">战绩 <b>${ladder.wins}胜 ${ladder.losses}负</b></span>
          <span class="pc-chip">评级 <b>${tier ?? '未定级'}</b></span>
          <span class="pc-chip">收藏 <b>${stats.uniqueOwned}/${stats.totalUnique}</b>（紫 ${stats.epicOwned}/${stats.epicTotal} · 蓝 ${stats.rareOwned}/${stats.rareTotal}）</span>
          <span class="pc-chip">卡包 <b>${ladder.packs}</b> · 牌尘 <b>${ladder.dust}</b></span>
          <span class="pc-chip">防守捷报 <b>${ladder.defenseReport.wins} 胜 / ${defTotal} 场 (${defRate})</b></span>
        </div>
        <p class="hint" style="margin-bottom:12px">
          当前出战卡组：<b>${esc(ladder.deckName)}</b>（${COACH_STYLE_LABELS[ladder.coachStyle]} · ${ladder.deck.length}/${PITCH_CARDS_DECK_SIZE} 张）。<br/>
          <b>正式天梯自动按当前分数随机匹配对手，优先匹配同分段全服真人牌组${isOnlineMode() && lb ? `（当前真人牌组池 ${humanDeckCount} 副）` : ''}</b>，高分段附近无真人时由相近分数名帅幽灵补位。
        </p>
        <div class="btn-row" style="align-items:center;flex-wrap:wrap">
          ${
            isRankedOpen
              ? '<button class="btn primary" data-action="pc-start-match" data-mode="ranked">开始正式天梯对决（自动按分匹配）</button>'
              : `<button class="btn" disabled>正式天梯将于 S${PITCH_CARDS_MIN_SEASON} 开放</button>`
          }
          <button class="btn" data-action="pc-switch-tab" data-tab="leaderboard">完整天梯榜${lb ? ` (${lb.totalPlayers}人)` : ''}</button>
          <button class="btn" data-action="pc-switch-tab" data-tab="packs">卡包抽卡${ladder.packs > 0 ? ` (${ladder.packs}包)` : dailyReady ? ' (免费可领)' : ''}</button>
          <button class="btn" data-action="pc-switch-tab" data-tab="deck">编辑 ${PITCH_CARDS_DECK_SIZE} 张卡组</button>
        </div>
        <div class="pc-practice-bar">
          <button class="btn small ${isRankedOpen ? '' : 'primary'}" data-action="pc-start-match" data-mode="practice">自由练习（不计天梯分）</button>
          <label class="pc-practice-label" for="pc-practice-opp-select">练习对手：</label>
          <select id="pc-practice-opp-select" data-action="pc-change-practice-opp">
            <option value="">自动按分随机匹配（含真人牌组）</option>
            ${MASTER_GHOST_SNAPSHOTS.map(
              (g) =>
                `<option value="${g.id}" ${pitchCardsUi.practiceOpponentId === g.id ? 'selected' : ''}>${esc(g.ownerName)} · ${esc(g.deckName)} (${g.mmr})</option>`,
            ).join('')}
          </select>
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
    ${lobbyRankingsHtml}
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
            <li>共 ${stats.totalUnique} 张：普通 ${stats.commonTotal}、稀有 ${stats.rareTotal}、史诗 ${stats.epicTotal}。同名最多 2 张。每张卡的费用、战力和效果见卡面。</li>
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

function offlineLeaderboardView(ladder: PitchCardLadderState, now: number): PitchCardLeaderboardView {
  const rows = [
    {
      accountId: 'local-player',
      clubName: game.clubName || '我的俱乐部',
      clubColor: game.world?.clubs.find((c) => c.id === 'player')?.color,
      mmr: ladder.mmr,
      peakMmr: ladder.peakMmr,
      ladderTier: currentPitchCardTier(ladder),
      wins: ladder.wins,
      losses: ladder.losses,
      rankedGames: ladder.rankedGames,
      streak: ladder.streak,
      defenseWins: ladder.defenseReport.wins,
      defenseLosses: ladder.defenseReport.losses,
      deckName: ladder.deckName,
      coachStyle: ladder.coachStyle,
      isSelf: true,
    },
    ...MASTER_GHOST_SNAPSHOTS.map((g) => ({
      accountId: g.id,
      clubName: g.ownerName,
      clubColor: g.clubColor,
      mmr: g.mmr,
      peakMmr: g.mmr,
      wins: 0,
      losses: 0,
      rankedGames: 1,
      streak: 0,
      defenseWins: g.defenseWins ?? 0,
      defenseLosses: g.defenseLosses ?? 0,
      deckName: g.deckName,
      coachStyle: g.coachStyle,
    })),
  ]
  return buildPitchCardLeaderboard({
    seasonIndex: game.season.index,
    updatedAt: now,
    rows,
  })
}

function renderLeaderboardEntryRow(entry: PitchCardLeaderboardEntry): string {
  const rankClass = entry.rank <= 3 ? ` pc-lb-rank--${entry.rank}` : ''
  const defTotal = entry.defenseWins + entry.defenseLosses
  const recordText = entry.rankedGames > 0
    ? (() => {
        const winPct = Math.round((entry.wins / entry.rankedGames) * 100)
        return `<b>${entry.wins}胜 ${entry.losses}负</b> <span class="muted">(${winPct}%)</span>`
      })()
    : '<span class="muted">未参战</span>'
  const defText = defTotal > 0
    ? `${entry.defenseWins}胜/${defTotal}场`
    : '<span class="muted">-</span>'
  const deckText = entry.deckName
    ? `${esc(entry.deckName)}${entry.coachStyle ? ` <span class="muted">· ${COACH_STYLE_LABELS[entry.coachStyle]}</span>` : ''}`
    : '<span class="muted">初始默认</span>'
  const tierBadge = entry.clubTier && CLUB_TIER_SHORT[entry.clubTier]
    ? `<span class="pc-lb-league">${CLUB_TIER_SHORT[entry.clubTier]}</span>`
    : ''
  const dotStyle = entry.clubColor ? `style="background:${esc(entry.clubColor)}"` : ''
  const clubHtml = styledClubName(entry.clubId, entry.clubName, Boolean(entry.isSelf), entry.cosmetics)
  return `<tr class="pc-lb-row${entry.isSelf ? ' is-self' : ''}${entry.rankedGames === 0 ? ' is-idle' : ''}">
    <td><span class="pc-lb-rank${rankClass}">#${entry.rank}</span></td>
    <td>
      <div class="pc-lb-club">
        <span class="pc-lb-dot" ${dotStyle}></span>
        <span class="pc-lb-name">${clubHtml}</span>
        ${tierBadge}
        ${entry.isSelf ? tag('我', 'good') : ''}
        ${entry.aiTakeover ? tag('AI托管', '') : ''}
      </div>
    </td>
    <td>${tag(entry.rankLabel, entry.mmr >= 1450 ? 'gold' : entry.mmr >= 1100 ? 'good' : '')}</td>
    <td class="num"><b>${entry.mmr}</b> <span class="muted">/ 最高 ${entry.peakMmr}</span></td>
    <td>${recordText}</td>
    <td>${defText}</td>
    <td class="pc-lb-deck">${deckText}</td>
  </tr>`
}

function renderLobbyLeaderboardSection(ladder: PitchCardLadderState, isRankedOpen: boolean, now: number): string {
  const online = isOnlineMode()
  const lb = online ? currentOnlineLeaderboard() : offlineLeaderboardView(ladder, now)
  if (online && !lb) {
    return panel(
      `S${game.season.index} 全服天梯实时排名`,
      `<div class="pad">${leaderboardError
        ? `<p class="hint" style="margin-bottom:8px">加载失败：${esc(leaderboardError)}</p><button class="btn small" data-action="pc-leaderboard-refresh">重新加载</button>`
        : '<p class="hint">正在加载全服玩家实时天梯排名…</p>'}</div>`,
      { flush: true },
    )
  }
  const view = lb!
  const activeCount = view.activePlayers
  const previewLimit = Math.max(12, Math.min(25, activeCount + 3))
  const picked = view.entries.slice(0, previewLimit)
  const myEntry = view.entries.find((e) => e.isSelf)
  if (myEntry && !picked.some((e) => e.isSelf)) {
    picked.push(myEntry)
  }
  const hasMore = view.entries.length > picked.length
  return panel(
    `S${view.seasonIndex} 全服天梯实时排名${myEntry ? ` · 我的名次 #${myEntry.rank} / ${view.totalPlayers}` : ` · 共 ${view.totalPlayers} 人`}`,
    `<div class="pad">
      <div class="pc-lb-lobby-head">
        <p class="hint" style="margin:0">${online
          ? `已参战 <b>${view.activePlayers}</b> 人 / 全服共 <b>${view.totalPlayers}</b> 名玩家${isRankedOpen ? '' : '（练习桌预览）'}`
          : '单机离线预览榜（联机展示全服全部玩家排名）'}</p>
        <div class="pc-lb-controls">
          ${online ? `<button class="btn small" data-action="pc-leaderboard-refresh" ${leaderboardLoading ? 'disabled' : ''}>${leaderboardLoading ? '刷新中…' : '刷新'}</button>` : ''}
          <button class="btn small primary" data-action="pc-switch-tab" data-tab="leaderboard">查看全部 ${view.totalPlayers} 名玩家排名</button>
        </div>
      </div>
      <div class="pc-lb-table-wrap">
        <table class="tbl pc-lb-table">
          <thead>
            <tr>
              <th>排名</th>
              <th>俱乐部</th>
              <th>段位</th>
              <th class="num">天梯分</th>
              <th>战绩</th>
              <th>防守</th>
              <th>出战卡组</th>
            </tr>
          </thead>
          <tbody>${picked.map(renderLeaderboardEntryRow).join('')}</tbody>
        </table>
      </div>
      ${hasMore ? `<div style="margin-top:10px;text-align:center"><button class="btn small" data-action="pc-switch-tab" data-tab="leaderboard">展开剩余 ${view.entries.length - picked.length} 名玩家（查看全部 ${view.totalPlayers} 人）</button></div>` : ''}
    </div>`,
    { flush: true },
  )
}

function renderLeaderboardTab(ladder: PitchCardLadderState, isRankedOpen: boolean, now: number): string {
  const online = isOnlineMode()
  const view = online ? currentOnlineLeaderboard() : offlineLeaderboardView(ladder, now)

  if (online && !view) {
    return panel(
      `S${game.season.index} 绿茵牌局 · 全服天梯榜`,
      `<div class="pad">
        ${leaderboardError
          ? `<p class="hint" style="margin-bottom:10px">加载失败：${esc(leaderboardError)}</p><button class="btn small" data-action="pc-leaderboard-refresh">重新加载</button>`
          : '<p class="hint">正在拉取全服所有玩家的天梯排名…</p>'}
      </div>`,
      { flush: true },
    )
  }

  const lb = view!
  const myEntry = lb.entries.find((e) => e.isSelf)
  const filtered = pitchCardsUi.leaderboardFilter === 'active'
    ? lb.entries.filter((e) => e.rankedGames > 0)
    : lb.entries

  const summaryHtml = `
    <div class="pc-lb-summary">
      <div class="pc-chips">
        ${tag(myEntry ? `我的排名 · 第 ${myEntry.rank} / ${lb.totalPlayers} 名` : `共 ${lb.totalPlayers} 名玩家`, 'gold')}
        <span class="pc-chip">当前段位 <b>${pitchCardRankLabel(myEntry?.mmr ?? ladder.mmr)}</b></span>
        <span class="pc-chip">天梯分 <b>${myEntry?.mmr ?? ladder.mmr}</b>（最高 ${myEntry?.peakMmr ?? ladder.peakMmr}）</span>
        <span class="pc-chip">已参战 <b>${lb.activePlayers}</b> / ${lb.totalPlayers} 人</span>
      </div>
      <div class="pc-lb-controls">
        <div class="seg">
          <button class="${pitchCardsUi.leaderboardFilter === 'all' ? 'active' : ''}" data-action="pc-leaderboard-filter" data-filter="all">全部玩家 (${lb.totalPlayers})</button>
          <button class="${pitchCardsUi.leaderboardFilter === 'active' ? 'active' : ''}" data-action="pc-leaderboard-filter" data-filter="active">仅已参战 (${lb.activePlayers})</button>
        </div>
        ${online ? `<button class="btn small" data-action="pc-leaderboard-refresh" ${leaderboardLoading ? 'disabled' : ''}>${leaderboardLoading ? '刷新中…' : '刷新排行'}</button>` : ''}
      </div>
    </div>
  `

  const rowsHtml = filtered.length
    ? filtered.map(renderLeaderboardEntryRow).join('')
    : `<tr><td colspan="7" class="muted" style="text-align:center;padding:18px">当前筛选下暂无玩家记录，先打一局正式天梯吧！</td></tr>`

  const subtitle = online
    ? `S${lb.seasonIndex} 全服所有玩家实时天梯排名（共 ${lb.totalPlayers} 人 · 按天梯分、已参战、最高分、胜场排序）${isRankedOpen ? '' : ' · 练习桌预览模式'}`
    : '单机离线预览榜（联机模式将展示全服所有真实玩家排名）'

  return `
    ${summaryHtml}
    ${panel(
      `全服天梯排行榜 · 全部 ${lb.totalPlayers} 名玩家`,
      `<div class="pad">
        <p class="hint" style="margin-bottom:10px">${subtitle}${leaderboardError ? ` · 上次刷新失败：${esc(leaderboardError)}` : ''}</p>
        <div class="pc-lb-table-wrap">
          <table class="tbl pc-lb-table">
            <thead>
              <tr>
                <th>排名</th>
                <th>俱乐部</th>
                <th>段位</th>
                <th class="num">天梯分</th>
                <th>战绩</th>
                <th>防守</th>
                <th>出战卡组</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </div>`,
      { flush: true },
    )}
  `
}

export function renderPitchCardsScreen(opts?: { showBackToEvents?: boolean }): string {
  if (lesson) return `<div class="pc-shell">${rulesButton}${renderPitchArena(lesson, pitchCardsUi.selectedHandIndex, true)}</div>`
  const now = isOnlineMode() ? serverNow() : Date.now()
  const ladder = ensurePitchCards(game, now)
  const isRankedOpen = featuredEventForSeason(game.season.index) === 'pitch_cards'
  const dailyReady = canClaimDailyPitchCardPacks(ladder, now)
  const lb = currentOnlineLeaderboard()

  const body =
    pitchCardsUi.tab === 'leaderboard'
      ? renderLeaderboardTab(ladder, isRankedOpen, now)
      : pitchCardsUi.tab === 'packs'
        ? renderPacksTab(ladder, now)
        : pitchCardsUi.tab === 'deck'
          ? renderDeckBuilder(ladder)
          : pitchCardsUi.tab === 'rewards'
            ? renderRewardsTab(ladder, isRankedOpen)
            : ladder.activeMatch && (!ladder.activeMatch.ended || justFinishedMatchId === ladder.activeMatch.matchId)
              ? renderPitchArena(ladder.activeMatch, pitchCardsUi.selectedHandIndex)
              : renderLobby(ladder, isRankedOpen, now)

  const packsTabLabel =
    ladder.packs > 0 ? `卡包抽卡 (${ladder.packs})` : dailyReady ? '卡包抽卡 · 免费' : '卡包抽卡'
  const lbTabLabel = lb ? `天梯排行 (${lb.totalPlayers})` : '天梯排行'

  return `
    <div class="pc-shell">
      <div class="pc-hero">
        <div class="pc-hero-meta">
          ${tag(isRankedOpen ? `S${game.season.index} 正式天梯` : 'TCG 练习桌预览', isRankedOpen ? 'gold' : 'good')}
          <span class="pc-hero-title">绿茵牌局 · 三路争夺</span>
          ${rulesButton}
          <span class="muted" style="font-size:12px">段位 <b>${pitchCardRankLabel(ladder.mmr)}</b> (${ladder.mmr})${lb?.myRank ? ` · 排名 <b>#${lb.myRank}/${lb.totalPlayers}</b>` : ''} · 卡包 <b>${ladder.packs}</b> · 牌尘 <b>${ladder.dust}</b></span>
        </div>
        <div class="pc-event-tabs">
          <div class="seg">
            <button class="${pitchCardsUi.tab === 'play' ? 'active' : ''}" data-action="pc-switch-tab" data-tab="play">对战牌桌</button>
            <button class="${pitchCardsUi.tab === 'leaderboard' ? 'active' : ''}" data-action="pc-switch-tab" data-tab="leaderboard">${lbTabLabel}</button>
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

async function dismissEndedPitchCardMatch(commitOffline: OfflineCommitFn): Promise<void> {
  const active = game.seasonEvents?.pitchCards?.activeMatch
  if (!active?.ended) return
  if (dismissingMatchId === active.matchId) return
  dismissingMatchId = active.matchId
  try {
    await dispatchPitchCardsAction({ action: 'pitch_cards_dismiss_match' }, commitOffline)
  } catch {
    // 网络抖动时不影响退出结算画面，下次开局会自动覆盖旧终局。
  } finally {
    if (dismissingMatchId === active.matchId) dismissingMatchId = undefined
  }
}

export function leavePitchCardsScreen(commitOffline: OfflineCommitFn): void {
  const active = game.seasonEvents?.pitchCards?.activeMatch
  const hadJustFinished = Boolean(justFinishedMatchId && active?.ended && active.matchId === justFinishedMatchId)
  justFinishedMatchId = undefined
  resetPlaySelection()
  if (hadJustFinished) {
    void dismissEndedPitchCardMatch(commitOffline)
  }
}

export async function handlePitchCardsUiAction(
  action: string,
  el: HTMLElement,
  commitOffline: OfflineCommitFn,
): Promise<boolean> {
  if (!action.startsWith('pc-')) return false
  if (action === 'pc-inspect') {
    const id = el.dataset.card as PitchCardId
    if (!Object.hasOwn(PITCH_CARDS, id)) return true
    const dialog = document.createElement('dialog')
    dialog.className = 'pc-inspect'
    dialog.setAttribute('aria-label', PITCH_CARDS[id].name)
    dialog.innerHTML = `${foilCard(PITCH_CARDS[id])}<form method="dialog"><button class="btn" autofocus>关闭</button></form>`
    dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close() })
    dialog.addEventListener('keydown', event => event.stopPropagation())
    dialog.addEventListener('close', () => dialog.remove(), { once: true })
    document.body.append(dialog)
    dialog.showModal()
    return true
  }
  if (action === 'pc-rules') {
    showPitchCardRules()
    return true
  }
  if (action === 'pc-lesson-start' || action === 'pc-lesson-exit') {
    lesson = action === 'pc-lesson-start' ? createLesson() : null
    resetPlaySelection()
    return true
  }
  if (action === 'pc-lobby') {
    justFinishedMatchId = undefined
    resetPlaySelection()
    leaderboardFetchedAt = 0
    await dismissEndedPitchCardMatch(commitOffline)
    if (isOnlineMode()) void refreshPitchCardsLeaderboard(true)
    return true
  }
  const now = isOnlineMode() ? serverNow() : Date.now()
  const ladder = ensurePitchCards(game, now)

  if (action === 'pc-switch-tab') {
    const tab = el.dataset.tab as PitchCardsTab | undefined
    if (tab === 'play' || tab === 'leaderboard' || tab === 'packs' || tab === 'deck' || tab === 'rewards') {
      const leavingEndedArena = tab !== 'play' && Boolean(game.seasonEvents?.pitchCards?.activeMatch?.ended)
      pitchCardsUi.tab = tab
      resetPlaySelection()
      if (leavingEndedArena) {
        justFinishedMatchId = undefined
        void dismissEndedPitchCardMatch(commitOffline)
      }
      if (tab === 'leaderboard' && isOnlineMode()) {
        await refreshPitchCardsLeaderboard(true)
      }
    }
    return true
  }
  if (action === 'pc-leaderboard-filter') {
    const filter = el.dataset.filter
    if (filter === 'all' || filter === 'active') pitchCardsUi.leaderboardFilter = filter
    return true
  }
  if (action === 'pc-leaderboard-refresh') {
    if (isOnlineMode()) await refreshPitchCardsLeaderboard(true)
    return true
  }
  if (action === 'pc-close-practice') {
    ui.pitchCardsPracticeOpen = false
    justFinishedMatchId = undefined
    resetPlaySelection()
    if (game.seasonEvents?.pitchCards?.activeMatch?.ended) {
      void dismissEndedPitchCardMatch(commitOffline)
    }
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
        justFinishedMatchId = undefined
      }
    } catch (err) {
      ui.notice = err instanceof Error ? err.message : '开局失败'
    }
    return true
  }
  if (action === 'pc-forfeit') {
    try {
      const prevMatchId = ladder.activeMatch && !ladder.activeMatch.ended ? ladder.activeMatch.matchId : undefined
      const res = await dispatchPitchCardsAction({ action: 'pitch_cards_forfeit' }, commitOffline)
      if (res.ok) {
        const after = game.seasonEvents?.pitchCards?.activeMatch
        if (prevMatchId && after?.ended && after.matchId === prevMatchId) {
          justFinishedMatchId = after.matchId
        }
        leaderboardFetchedAt = 0
      }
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

  const match = lesson ?? ladder.activeMatch
  if (!match || match.ended) return true
  const send = async (move: PitchCardMove) => {
    try {
      const prevMatchId = !lesson && !match.ended ? match.matchId : undefined
      const res = lesson ? applyPitchCardMove(lesson, 0, move)
        : await dispatchPitchCardsAction({ action: 'pitch_cards_move', move }, commitOffline)
      if (res.ok) {
        resetPlaySelection()
        const after = !lesson ? game.seasonEvents?.pitchCards?.activeMatch : undefined
        if (prevMatchId && after?.ended && after.matchId === prevMatchId) {
          justFinishedMatchId = after.matchId
          leaderboardFetchedAt = 0
        }
      } else ui.notice = res.error ?? '操作失败'
    } catch (err) {
      ui.notice = err instanceof Error ? err.message : '操作失败'
    }
  }
  const stamp = moveStamp(match)
  if (action === 'pc-end-turn') await send({ ...stamp, type: 'end_turn' })
  if (action === 'pc-undo') await send({ ...stamp, type: 'undo' })
  if (action === 'pc-card-click') {
    const index = Number(el.dataset.index)
    if (match.sides[0].hand[index]) pitchCardsUi.selectedHandIndex = pitchCardsUi.selectedHandIndex === index ? null : index
  }
  if (action === 'pc-deploy-zone' && el.getAttribute('aria-disabled') !== 'true' && pitchCardsUi.selectedHandIndex !== null) {
    await send({ ...stamp, type: 'play_card', handIndex: pitchCardsUi.selectedHandIndex, zone: Number(el.dataset.zone) as PitchCardZone })
  }
  return true
}
