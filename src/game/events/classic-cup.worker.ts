import { playDueOfflineClassicRound, type OfflineClassicGame } from './classic-cup-offline.ts'

export type ClassicRoundRequest = { state: OfflineClassicGame; now: number }
export type ClassicRoundReply = { ok: true; state: OfflineClassicGame } | { ok: false; error: string }

self.onmessage = ({ data }: MessageEvent<ClassicRoundRequest>) => {
  let reply: ClassicRoundReply
  try {
    const outcome = playDueOfflineClassicRound(data.state, data.now)
    reply = outcome.ok ? { ok: true, state: data.state } : { ok: false, error: outcome.error ?? '活动本轮无法结算' }
  } catch (error) {
    reply = { ok: false, error: error instanceof Error ? error.message : '活动比赛模拟失败' }
  }
  self.postMessage(reply)
}
