export type AmbitionLedger = {
  version: 1
  entries: { sourceId: string; originalPoints: number; ageMatches: number }[]
  settledMatchIds: string[]
}

const validId = (id: string): boolean => typeof id === 'string' && id.trim().length > 0
const round = (n: number): number => Math.round(n * 100) / 100

export function createAmbitionLedger(): AmbitionLedger {
  return { version: 1, entries: [], settledMatchIds: [] }
}

/** Source receipts are retained after decay so the same event cannot be awarded again. */
export function addAmbitionContribution(ledger: AmbitionLedger, sourceId: string, points: number): { ledger: AmbitionLedger; changed: boolean } {
  if (ledger.version !== 1) throw new Error('Unsupported ambition ledger version')
  if (!validId(sourceId) || !Number.isFinite(points) || points < -10 || points > 10) throw new Error('Invalid ambition contribution')
  const existing = ledger.entries.find(entry => entry.sourceId === sourceId)
  if (existing) {
    if (existing.originalPoints !== points) throw new Error('Conflicting ambition contribution')
    return { ledger, changed: false }
  }
  return { ledger: { ...ledger, entries: [...ledger.entries, { sourceId, originalPoints: points, ageMatches: 0 }] }, changed: true }
}

/** Called once for each newly settled official match, not by rendering or wall-clock time. */
export function advanceAmbition(ledger: AmbitionLedger, matchId: string): { ledger: AmbitionLedger; changed: boolean } {
  if (ledger.version !== 1) throw new Error('Unsupported ambition ledger version')
  if (!validId(matchId)) throw new Error('Invalid match ID')
  if (ledger.settledMatchIds.includes(matchId)) return { ledger, changed: false }
  return { ledger: { ...ledger, settledMatchIds: [...ledger.settledMatchIds, matchId], entries: ledger.entries.map(entry => ({ ...entry, ageMatches: Math.min(13, entry.ageMatches + 1) })) }, changed: true }
}

export function ambitionTotal(ledger: AmbitionLedger): number {
  if (ledger.version !== 1) throw new Error('Unsupported ambition ledger version')
  const total = ledger.entries.reduce((sum, entry) => sum + entry.originalPoints * Math.max(0, 1 - Math.max(0, entry.ageMatches - 3) / 10), 0)
  return round(Math.max(-15, Math.min(10, total)))
}
