import { simulateTour } from '../tours.ts'
import type { TourGame, TourRequest, Tours } from './model.ts'

export type TourReply = { ok: true; tours: Tours } | { ok: false; error: string }
self.onmessage = async ({ data }: MessageEvent<{ game: TourGame; action: TourRequest }>) => {
  try {
    const tours = await simulateTour(data.game, data.action)
    self.postMessage({ ok: true, tours } satisfies TourReply)
  } catch (error) {
    self.postMessage({ ok: false, error: error instanceof Error ? error.message : '挑战模拟失败' } satisfies TourReply)
  }
}
