import type { Screen } from '../src/ui/state.ts'

/**
 * 小助手回答里的跳转链接。
 * - LLM 可写 `[页面名](nav:页面id)`；服务端只接受白名单页面，转成内部标记 `[[nav:页面id|页面名]]`。
 * - `[[club:俱乐部id|名称]]` 只由服务端拼接（公开冠军 / 最强球员等），模型伪造的一律退化为纯文本。
 * - 界面只按固定格式渲染这些标记，玩家消息里的相同文本不会被当成链接。
 */
const SCREENS = ['home', 'lineup', 'academy', 'youth', 'inventory', 'training', 'season', 'cups', 'events', 'challenge', 'review', 'world', 'club', 'achievements', 'shop', 'transfer', 'match'] as const satisfies readonly Screen[]
export const NAV_SCREENS = new Set<string>(SCREENS)

const NAV_TOKEN = /\[([^[\]\n]{1,16})\]\(nav:([^)\n]{1,32})\)/gu
const CLUB_TOKEN = /\[([^[\]\n]{1,16})\]\(club:([A-Za-z0-9_-]{1,40})\)/gu
const MARKER = /\[\[(?:nav:([a-z]+)|club:([A-Za-z0-9_-]+))\|([^[\]\n]{1,24})\]\]/gu

/** 模型草稿 → 可发布文本：伪造的内部标记先退化成纯文本，再转换合法的 nav 链接。 */
export function toAssistantLinks(text: string): string {
  return text
    .replace(MARKER, '$3')
    .replace(CLUB_TOKEN, '$1')
    .replace(NAV_TOKEN, (whole, label: string, screen: string) =>
      NAV_SCREENS.has(screen) ? `[[nav:${screen}|${label}]]` : label)
}

/** 送给模型的资料里不保留链接标记，只留名称。 */
export function assistantContextText(text: string): string {
  return text.replace(MARKER, '$3')
}

export const clubLinkMarker = (clubId: string, label: string): string => `[[club:${clubId}|${label}]]`
