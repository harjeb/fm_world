import { describe, expect, it } from 'vitest'
import { addAmbitionContribution, advanceAmbition, ambitionTotal, createAmbitionLedger } from '../src/game/satisfaction-contributions.ts'

describe('ambition contributions', () => {
  it('clamps independent source contributions without hiding their identities', () => {
    let ledger = createAmbitionLedger()
    ledger = addAmbitionContribution(ledger, 'board:2', 6).ledger
    ledger = addAmbitionContribution(ledger, 'promise:2', 6).ledger
    expect(ambitionTotal(ledger)).toBe(10)
    expect(ledger.entries.map(entry => entry.sourceId)).toEqual(['board:2', 'promise:2'])
    expect(addAmbitionContribution(ledger, 'board:2', 6).changed).toBe(false)
    expect(() => addAmbitionContribution(ledger, 'board:2', -6)).toThrow()
  })

  it('holds for three matches, then decays over ten, with idempotent ticks', () => {
    let ledger = addAmbitionContribution(createAmbitionLedger(), 'goal', -8).ledger
    for (let i = 1; i <= 3; i++) ledger = advanceAmbition(ledger, `m${i}`).ledger
    expect(ambitionTotal(ledger)).toBe(-8)
    const advanced = advanceAmbition(ledger, 'm4')
    expect(ambitionTotal(advanced.ledger)).toBe(-7.2)
    expect(advanceAmbition(advanced.ledger, 'm4').changed).toBe(false)
    ledger = advanced.ledger
    for (let i = 5; i <= 13; i++) ledger = advanceAmbition(ledger, `m${i}`).ledger
    expect(ambitionTotal(ledger)).toBe(0)
    expect(ledger.entries).toHaveLength(1)
    expect(addAmbitionContribution(ledger, 'goal', -8).changed).toBe(false)
  })

  it('rejects invalid source amounts and identifiers', () => {
    const ledger = createAmbitionLedger()
    expect(() => addAmbitionContribution(ledger, '', 1)).toThrow()
    expect(() => addAmbitionContribution(ledger, 'a', NaN)).toThrow()
    expect(() => addAmbitionContribution(ledger, 'a', -11)).toThrow()
    expect(() => advanceAmbition(ledger, '')).toThrow()
  })
})
