import type { AttrKey } from './types.ts'

export type TalentDelta = Partial<Record<AttrKey, number>>
export type TalentReward = { main: TalentDelta; hidden: TalentDelta }
export type TalentGrant = TalentReward & {
  id: string
  name: string
  /** Public histories can confirm an improvement without disclosing hidden keys or amounts. */
  hiddenImproved?: true
  matchId: string
  seasonIndex: number
  at: number
}
