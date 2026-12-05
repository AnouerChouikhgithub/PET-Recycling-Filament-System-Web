/**
 * Which machine the UI opens on.
 *
 * The old rule was "the first non-offline machine, else the first in the list".
 * With every machine offline that silently picked list[0] — on this bench that
 * is "Lab Unit 002", last seen in October, instead of the prototype on the desk.
 *
 * New rule, in order:
 *   1. the machine the user picked last (persisted), if it still exists;
 *   2. otherwise the machine that reported most recently (newest lastSeenAt);
 *   3. machines that never reported sort last; the API order breaks a tie.
 */
import type { Machine } from '../types/api'

export const SELECTED_MACHINE_KEY = '3awedlou.selectedMachine'

/** Epoch ms of the last report; -Infinity when the machine never reported. */
export function lastSeenMs(machine: Machine): number {
  if (!machine.lastSeenAt) return Number.NEGATIVE_INFINITY
  const ms = Date.parse(machine.lastSeenAt)
  return Number.isNaN(ms) ? Number.NEGATIVE_INFINITY : ms
}

/** The machine with the newest lastSeenAt, or null for an empty list. */
export function mostRecentlySeen(machines: Machine[]): Machine | null {
  let best: Machine | null = null
  for (const machine of machines) {
    if (best === null || lastSeenMs(machine) > lastSeenMs(best)) best = machine
  }
  return best
}

/**
 * Id to select for this machine list. A stored id that is not in the list
 * (deleted machine, another account) is ignored rather than trusted.
 */
export function resolveMachineId(machines: Machine[], storedId: string | null): string | null {
  if (machines.length === 0) return null
  if (storedId !== null && machines.some((machine) => machine.id === storedId)) return storedId
  const newest = mostRecentlySeen(machines)
  return newest !== null ? newest.id : machines[0].id
}

/** The last machine the user picked; null when nothing (usable) is stored. */
export function readStoredMachineId(): string | null {
  try {
    const value = localStorage.getItem(SELECTED_MACHINE_KEY)
    return value !== null && value !== '' ? value : null
  } catch {
    return null
  }
}

export function persistMachineId(id: string | null): void {
  try {
    if (id === null) localStorage.removeItem(SELECTED_MACHINE_KEY)
    else localStorage.setItem(SELECTED_MACHINE_KEY, id)
  } catch {
    /* private mode / storage disabled: selection just is not remembered */
  }
}
