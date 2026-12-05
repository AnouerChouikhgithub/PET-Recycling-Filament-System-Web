import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MachineSelector } from '../components/layout/MachineSelector'
import {
  SELECTED_MACHINE_KEY,
  mostRecentlySeen,
  persistMachineId,
  readStoredMachineId,
  resolveMachineId,
} from '../lib/machineSelection'
import type { Machine } from '../types/api'

function machine(overrides: Partial<Machine> = {}): Machine {
  return {
    id: 'm1',
    name: 'Prototype 001',
    identifier: '3awedlou-001',
    status: 'offline',
    reportedStatus: 'error',
    lastSeenAt: '2026-12-03T02:11:26+00:00',
    secondsSinceLastSeen: 4000,
    createdAt: '2026-10-02T11:46:59+00:00',
    updatedAt: '2026-12-03T02:11:26+00:00',
    owner: 'u1',
    ...overrides,
  }
}

// The exact bench regression: the stale machine is first in the API list.
const labUnit = machine({
  id: 'm2',
  name: 'Lab Unit 002',
  identifier: '3awedlou-002',
  lastSeenAt: '2026-10-02T08:46:57+00:00',
})
const prototype = machine()

describe('machine selection', () => {
  it('opens the most recently seen machine, not the first in the list', () => {
    expect(mostRecentlySeen([labUnit, prototype])?.id).toBe('m1')
    expect(resolveMachineId([labUnit, prototype], null)).toBe('m1')
  })

  it('keeps the machine the user picked last, even if another reported later', () => {
    expect(resolveMachineId([labUnit, prototype], 'm2')).toBe('m2')
  })

  it('ignores a stored id that is not in the list any more', () => {
    expect(resolveMachineId([labUnit, prototype], 'deleted-machine')).toBe('m1')
  })

  it('sorts machines that never reported last', () => {
    const never = machine({ id: 'm3', lastSeenAt: null, secondsSinceLastSeen: null })
    expect(resolveMachineId([never, prototype], null)).toBe('m1')
    // No machine ever reported: keep the API order.
    expect(resolveMachineId([never, machine({ id: 'm4', lastSeenAt: null })], null)).toBe('m3')
  })

  it('returns null for an empty list', () => {
    expect(resolveMachineId([], 'm1')).toBeNull()
    expect(mostRecentlySeen([])).toBeNull()
  })

  it('remembers a selection and forgets it again', () => {
    persistMachineId('m2')
    expect(readStoredMachineId()).toBe('m2')
    expect(localStorage.getItem(SELECTED_MACHINE_KEY)).toBe('m2')
    persistMachineId(null)
    expect(readStoredMachineId()).toBeNull()
  })
})

describe('MachineSelector', () => {
  it('lists every machine with offline state and reports the picked id', () => {
    const onSelect = vi.fn()
    render(<MachineSelector machines={[labUnit, prototype]} selectedId="m1" onSelect={onSelect} />)

    const select = screen.getByLabelText('Select machine') as HTMLSelectElement
    expect(select.value).toBe('m1')
    const labels = Array.from(select.options).map((option) => option.textContent)
    expect(labels).toEqual([
      'Lab Unit 002 · 3awedlou-002 (offline)',
      'Prototype 001 · 3awedlou-001 (offline)',
    ])

    fireEvent.change(select, { target: { value: 'm2' } })
    expect(onSelect).toHaveBeenCalledWith('m2')
  })

  it('is disabled when there is no machine', () => {
    render(<MachineSelector machines={[]} selectedId={null} onSelect={vi.fn()} />)
    const select = screen.getByLabelText('Select machine') as HTMLSelectElement
    expect(select.disabled).toBe(true)
    expect(select.value).toBe('')
  })
})
