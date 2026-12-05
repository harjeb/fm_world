/** 域名切换过渡提示：仅在第 3 赛季期间每次刷新页面弹出，第 4 赛季开启后自动停止。 */
export const DOMAIN_NOTICE_SEASON = 3
export const DOMAIN_NOTICE_URL = 'https://fm.gworld.work'
export const DOMAIN_NOTICE_OLD_HOST = 'fm.fzhj.pro'

export type DomainNoticeCheck = {
  dismissed: boolean
  /** 正在登录弹窗、选队或展示版本更新说明时不重叠拦截。 */
  blocked: boolean
  /** 优先使用服务器公开配置里的赛季号；已进入联机界面时可回退个人状态里的世界赛季号。 */
  publicSeasonIndex: number | null
  bootGate: boolean
  onlineMode: boolean
  gameSeasonIndex?: number | null
}

/** 计算当前是否应当显示「主页域名变更」提示框。 */
export function shouldShowDomainNotice(params: DomainNoticeCheck): boolean {
  if (params.dismissed || params.blocked) return false
  const effectiveSeason =
    params.publicSeasonIndex !== null
      ? params.publicSeasonIndex
      : !params.bootGate && params.onlineMode
        ? (params.gameSeasonIndex ?? null)
        : null
  return effectiveSeason === DOMAIN_NOTICE_SEASON
}
