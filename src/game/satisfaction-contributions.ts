export type ContributionKind = 'ambition' | 'relationship'

export type ContributionEntry = {
  sourceId: string
  originalPoints: number
  ageMatches: number
  /** All events caused by the same unresolved root share one negative budget. */
  rootId?: string
  /** Relationship penalties for unresolved concerns hold until the root cause is resolved. */
  resolved?: boolean
}

export type AmbitionLedger = {
  version: 1
  kind?: ContributionKind
  /** Matches a resolved contribution keeps its full value before linear recovery starts. */
  holdMatches?: number
  /** After the hold period the contribution reaches zero over this many matches. */
  decayMatches?: number
  entries: ContributionEntry[]
  settledMatchIds: string[]
}

const validId = (id: string): boolean => typeof id === 'string' && id.trim().length > 0
const round = (n: number): number => Math.round(n * 100) / 100

export function createAmbitionLedger(): AmbitionLedger {
  return { version: 1, kind: 'ambition', holdMatches: 3, decayMatches: 10, entries: [], settledMatchIds: [] }
}

/** Relationship events hold for two matches and then recover over ten; the source receipt is retained. */
export function createRelationshipLedger(): AmbitionLedger {
  return { version: 1, kind: 'relationship', holdMatches: 2, decayMatches: 10, entries: [], settledMatchIds: [] }
}

function assertLedger(ledger: AmbitionLedger): void {
  if (ledger.version !== 1 || !Array.isArray(ledger.entries) || !Array.isArray(ledger.settledMatchIds)) {
    throw new Error('Unsupported contribution ledger version')
  }
}

/** Source receipts are retained after decay so the same event cannot be awarded again. */
export function addAmbitionContribution(
  ledger: AmbitionLedger,
  sourceId: string,
  points: number,
  rootId?: string,
  options?: { resolved?: boolean },
): { ledger: AmbitionLedger; changed: boolean } {
  assertLedger(ledger)
  if (!validId(sourceId) || !Number.isFinite(points) || points < -10 || points > 10) throw new Error('Invalid ambition contribution')
  const existing = ledger.entries.find(entry => entry.sourceId === sourceId)
  if (existing) {
    if (existing.originalPoints !== points) throw new Error('Conflicting ambition contribution')
    return { ledger, changed: false }
  }
  const effectiveRoot = rootId
  const rootNegTotal = effectiveRoot
    ? ledger.entries
        .filter(entry => (entry.rootId ?? entry.sourceId) === effectiveRoot && entry.originalPoints < 0)
        .reduce((sum, entry) => sum + entry.originalPoints, 0)
    : 0
  const rootNegFloor = effectiveRoot?.startsWith('financial:') ? -30 : -15
  const bounded = points < 0 && effectiveRoot ? Math.max(rootNegFloor - rootNegTotal, points) : points
  return {
    ledger: {
      ...ledger,
      entries: [...ledger.entries, {
        sourceId,
        originalPoints: round(bounded),
        ageMatches: 0,
        ...(effectiveRoot ? { rootId: effectiveRoot } : {}),
        ...(options?.resolved !== undefined ? { resolved: options.resolved } : {}),
      }],
    },
    changed: true,
  }
}

export function markRelationshipRootResolved(ledger: AmbitionLedger, rootId: string): AmbitionLedger {
  assertLedger(ledger)
  if (!validId(rootId)) return ledger
  let changed = false
  const entries = ledger.entries.map(entry => {
    if ((entry.rootId ?? entry.sourceId) !== rootId || entry.resolved !== false) return entry
    changed = true
    return { ...entry, resolved: true }
  })
  return changed ? { ...ledger, entries } : ledger
}

/** Called once for each newly settled official match, not by rendering or wall-clock time. */
export function advanceAmbition(ledger: AmbitionLedger, matchId: string): { ledger: AmbitionLedger; changed: boolean } {
  assertLedger(ledger)
  if (!validId(matchId)) throw new Error('Invalid match ID')
  if (ledger.settledMatchIds.includes(matchId)) return { ledger, changed: false }
  return {
    ledger: {
      ...ledger,
      settledMatchIds: [...ledger.settledMatchIds, matchId],
      entries: ledger.entries.map(entry => {
        if (ledger.kind === 'relationship' && entry.originalPoints < 0 && entry.resolved === false) return entry
        return {
          ...entry,
          ageMatches: Math.min((ledger.holdMatches ?? 3) + (ledger.decayMatches ?? 10), entry.ageMatches + 1),
        }
      }),
    },
    changed: true,
  }
}

function totalOf(ledger: AmbitionLedger): number {
  assertLedger(ledger)
  const hold = ledger.holdMatches ?? 3
  const decay = ledger.decayMatches ?? 10
  const perRoot = new Map<string, number>()
  for (const entry of ledger.entries) {
    const root = entry.rootId ?? entry.sourceId
    const value = entry.originalPoints * Math.max(0, 1 - Math.max(0, entry.ageMatches - hold) / decay)
    perRoot.set(root, (perRoot.get(root) ?? 0) + value)
  }
  let total = 0
  for (const [root, value] of perRoot.entries()) total += Math.max(root.startsWith('financial:') ? -30 : -15, value)
  return round(total)
}

export function ambitionTotal(ledger: AmbitionLedger): number {
  return round(Math.max(-15, Math.min(10, totalOf(ledger))))
}

/** Relationship events share the same decay machinery but allow a wider total budget. */
export function relationshipTotal(ledger: AmbitionLedger): number {
  return round(Math.max(-30, Math.min(10, totalOf(ledger))))
}
