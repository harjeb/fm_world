import { publicClubCosmetics, type PublicClubCosmetics } from '../src/game/club-cosmetics.ts'
import { CHAT_PUBLIC_ENTITY_LIMIT, normalizeChatText, sanitizeChatColor, type ChatPublicEntityCard } from '../src/game/chat.ts'
import { POSITIONS, type Player, type TierId } from '../src/game/types.ts'
import { assistantContextText } from './chat-assistant-links.ts'
import { FAQ_REFUSAL } from './chat-assistant-faq.ts'

/** 仅供服务器使用；实体卡本身只包含世界页已经公开的少量字段。 */
export type AssistantPublicClub = PublicClubCosmetics & {
  id: string
  name: string
  color: string
  tier: TierId | 'legend'
  players: readonly Player[]
}

const norm = (value: string): string => value.normalize('NFKC').toLocaleLowerCase('zh-CN')
const safeName = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 120 && normalizeChatText(value) === value
const safeId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 120
const GENERIC_NAMES = new Set(['球员', '球队', '主队', '客队', '冠军', '冠军杯', '联赛', '杯赛', '赛季', '世界', '培养', '转会', '青训', '小助手', '球场', '俱乐部', '游戏'])

function findName(text: string, name: string, from = 0): number {
  let index = text.indexOf(name, from)
  while (index >= 0) {
    const before = text[index - 1] ?? ''
    const after = text[index + name.length] ?? ''
    const badLeft = /[a-z0-9]/u.test(name[0]) && /[a-z0-9_]/u.test(before)
    const badRight = /[a-z0-9]/u.test(name.at(-1) ?? '') && /[a-z0-9_]/u.test(after)
    if (!badLeft && !badRight) return index
    index = text.indexOf(name, index + 1)
  }
  return -1
}

/**
 * 对已经通过审核的回答匹配真实公开实体；不相信模型生成的 ID，不查私有账号数据。
 * 同名球员必须由「球员（球队）」消歧；同名球队只有服务端生成的球队链接才能消歧。
 * 最多发送 3 张球员和 3 张球队卡，找不到或无法唯一识别时只保留原文字。
 */
export function assistantEntityCards(
  answer: string,
  clubs: Iterable<AssistantPublicClub>,
  playerCA: (player: Player) => number,
): ChatPublicEntityCard[] {
  if (!answer || answer === FAQ_REFUSAL || /暂时没能完成回答|暂未查到|没有已公布|没有公开|暂无公开|无法确认|无法查询|找不到|未查到|(?:没有|缺少|无法提供)[^。！？]{0,24}(?:公开)?(?:资料|信息|名单|记录|数据)/u.test(answer)) return []
  const text = norm(assistantContextText(answer))
  const clubGroups = new Map<string, AssistantPublicClub[]>()
  const playerGroups = new Map<string, { player: Player; club: AssistantPublicClub }[]>()
  for (const club of clubs) {
    if (!safeId(club.id) || !safeName(club.name)) continue
    const clubName = norm(club.name)
    // 单字队名仅在服务端已给出明确球队链接时匹配，避免普通文字误触。
    const linkedClub = answer.includes(`[[club:${club.id}|`)
    if (findName(text, clubName) >= 0 && (linkedClub || (Array.from(clubName).length >= 2 && !GENERIC_NAMES.has(clubName)))) {
      const group = clubGroups.get(clubName) ?? []
      group.push(club)
      clubGroups.set(clubName, group)
    }
    for (const player of club.players) {
      if (!safeId(player.id) || !safeName(player.name)) continue
      const name = norm(player.name)
      const explicitPair = text.includes(`${name}(${norm(club.name)})`)
      if ((!explicitPair && (Array.from(name).length < 2 || GENERIC_NAMES.has(name))) || findName(text, name) < 0) continue
      const group = playerGroups.get(name) ?? []
      group.push({ player, club })
      playerGroups.set(name, group)
    }
  }

  // 如果一个名字只作为另一个更长的已匹配名字的一部分出现，就不生成误导性的短名卡片。
  const names = [...new Set([...clubGroups.keys(), ...playerGroups.keys()])]
  const standaloneIndex = (name: string): number => {
    let index = findName(text, name)
    while (index >= 0) {
      const covered = names.some(other => other !== name && other.length > name.length && (() => {
        let start = findName(text, other)
        while (start >= 0 && start <= index) {
          if (index + name.length <= start + other.length) return true
          start = findName(text, other, start + 1)
        }
        return false
      })())
      if (!covered) return index
      index = findName(text, name, index + 1)
    }
    return -1
  }

  const candidates: { index: number; card: ChatPublicEntityCard }[] = []
  for (const [name, group] of playerGroups) {
    const index = standaloneIndex(name)
    if (index < 0) continue
    const identified = group.length === 1 && !clubGroups.has(name) ? group : group.filter(({ player, club }) => {
      const pair = `${norm(player.name)}(${norm(club.name)})`
      return text.includes(pair) && group.filter(item => item.club.id === club.id).length === 1
    })
    for (const { player, club } of identified) {
      const ca = playerCA(player)
      if (!Number.isFinite(ca) || !player.positions) continue
      const position = POSITIONS.reduce((best, pos) => (player.positions[pos] > player.positions[best] ? pos : best), 'CM')
      candidates.push({ index, card: {
        kind: 'player', playerId: player.id, name: player.name, clubId: club.id, clubName: club.name,
        position, ca: Math.round(ca * 10) / 10,
        ...(safeName(player.country) ? { country: player.country } : {}),
        ...(typeof player.age === 'number' && Number.isFinite(player.age) ? { age: player.age } : {}),
      } })
    }
  }
  for (const [name, group] of clubGroups) {
    const index = standaloneIndex(name)
    if (index < 0) continue
    const identified = group.length === 1 && !playerGroups.has(name) ? group : group.filter(club => answer.includes(`[[club:${club.id}|`))
    for (const club of identified) {
      candidates.push({ index, card: { kind: 'club', clubId: club.id, name: club.name, color: sanitizeChatColor(club.color), tier: club.tier, ...publicClubCosmetics(club) } })
    }
  }
  candidates.sort((a, b) => a.index - b.index)
  const result: ChatPublicEntityCard[] = []
  let playerCount = 0
  let clubCount = 0
  const seen = new Set<string>()
  for (const { card } of candidates) {
    const key = card.kind === 'player' ? `player:${card.clubId}:${card.playerId}` : `club:${card.clubId}`
    if (seen.has(key) || (card.kind === 'player' ? playerCount >= 3 : clubCount >= 3)) continue
    seen.add(key)
    if (card.kind === 'player') playerCount++
    else clubCount++
    result.push(card)
    if (result.length >= CHAT_PUBLIC_ENTITY_LIMIT) break
  }
  return result
}
