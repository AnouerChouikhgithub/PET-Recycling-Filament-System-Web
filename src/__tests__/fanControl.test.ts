/**
 * Cooling-fan contract (web): one linked duty, or fan A and fan B apart.
 *
 * The patch built here is what PUT /api/machines/{id}/controls receives, so
 * these tests pin the wire shape: `fanLinked` selects the command, and the
 * linked mode never sends an A/B value.
 */
import { describe, expect, it } from 'vitest'
import { buildFanPatch, isFanDraftDirty } from '../lib/fanControl'
import { validateFanAPercent, validateFanBPercent } from '../lib/machineControls'

describe('fan A / fan B validation', () => {
  it('accepts the whole 0–100 percent range and nothing outside it', () => {
    expect(validateFanAPercent('0')).toEqual({ ok: true, value: 0 })
    expect(validateFanAPercent('100')).toEqual({ ok: true, value: 100 })
    expect(validateFanBPercent('45')).toEqual({ ok: true, value: 45 })

    expect(validateFanAPercent('101').ok).toBe(false)
    expect(validateFanBPercent('-1').ok).toBe(false)
    expect(validateFanAPercent('42.5').ok).toBe(false)
    expect(validateFanBPercent('fast').ok).toBe(false)
  })

  it('names the fan in the error message', () => {
    const a = validateFanAPercent('101')
    const b = validateFanBPercent('')
    expect(a.ok).toBe(false)
    expect(b.ok).toBe(false)
    if (!a.ok) expect(a.message).toContain('fan A')
    if (!b.ok) expect(b.message).toContain('fan B')
  })
})

describe('fan patch', () => {
  it('sends one duty when the speed applies to both fans', () => {
    const result = buildFanPatch({ linked: true, fanPercent: '60', fanAPercent: '', fanBPercent: '' })
    expect(result).toEqual({ ok: true, patch: { fanLinked: true, fanPercent: 60 } })
  })

  it('sends fan A and fan B apart with max(A, B) kept on fanPercent', () => {
    const result = buildFanPatch({ linked: false, fanPercent: '', fanAPercent: '80', fanBPercent: '45' })
    expect(result).toEqual({
      ok: true,
      patch: { fanLinked: false, fanAPercent: 80, fanBPercent: 45, fanPercent: 80 },
    })
  })

  it('computes the max the other way round too', () => {
    const result = buildFanPatch({ linked: false, fanPercent: '', fanAPercent: '10', fanBPercent: '35' })
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.patch.fanPercent).toBe(35)
  })

  it('refuses an empty or out-of-range field instead of sending a guess', () => {
    const empty = buildFanPatch({ linked: false, fanPercent: '', fanAPercent: '', fanBPercent: '40' })
    expect(empty.ok).toBe(false)

    const outOfRange = buildFanPatch({ linked: false, fanPercent: '', fanAPercent: '40', fanBPercent: '140' })
    expect(outOfRange.ok).toBe(false)

    const linkedEmpty = buildFanPatch({ linked: true, fanPercent: '', fanAPercent: '', fanBPercent: '' })
    expect(linkedEmpty.ok).toBe(false)
  })
})

describe('fan draft dirty state', () => {
  const saved = { fanLinked: true, fanPercent: 60, fanAPercent: null, fanBPercent: null }

  it('is clean when the draft matches the saved fan state', () => {
    expect(isFanDraftDirty({ linked: true, fanPercent: '60', fanAPercent: '', fanBPercent: '' }, saved)).toBe(false)
  })

  it('is dirty when the value or the linking mode changed', () => {
    expect(isFanDraftDirty({ linked: true, fanPercent: '65', fanAPercent: '', fanBPercent: '' }, saved)).toBe(true)
    expect(isFanDraftDirty({ linked: false, fanPercent: '', fanAPercent: '60', fanBPercent: '60' }, saved)).toBe(true)
  })

  it('treats an empty field as no edit and a missing save as an edit', () => {
    expect(isFanDraftDirty({ linked: true, fanPercent: '', fanAPercent: '', fanBPercent: '' }, saved)).toBe(false)
    expect(isFanDraftDirty({ linked: true, fanPercent: '60', fanAPercent: '', fanBPercent: '' }, null)).toBe(true)
  })

  it('compares each fan separately in unlinked mode', () => {
    const apart = { fanLinked: false, fanPercent: 80, fanAPercent: 80, fanBPercent: 45 }
    expect(isFanDraftDirty({ linked: false, fanPercent: '', fanAPercent: '80', fanBPercent: '45' }, apart)).toBe(false)
    expect(isFanDraftDirty({ linked: false, fanPercent: '', fanAPercent: '80', fanBPercent: '50' }, apart)).toBe(true)
  })
})
