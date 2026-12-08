/**
 * Cooling-fan control (web side of the shared fan contract).
 *
 * Both fans can share one duty ("Speed applies to both fans", the default), or
 * be driven separately. The patch this builds is exactly what
 * PUT /api/machines/{id}/controls accepts:
 *
 *   linked   → fanLinked: true,  fanPercent            (backend sends setFan)
 *   unlinked → fanLinked: false, fanAPercent,
 *              fanBPercent, fanPercent = max(A, B)     (setFanA + setFanB)
 *
 * `fanPercent` is still sent when unlinked because the contract keeps
 * `fanSpeed = max(A, B)` on the telemetry side; the backend picks the fan
 * command from `fanLinked`, never from the presence of a field.
 */
import type { MachineControlsPatch } from '../types/api'
import { validateFanAPercent, validateFanBPercent, validateFanPercent } from './machineControls'

export interface FanDraft {
  /** The "Speed applies to both fans" checkbox. */
  linked: boolean
  /** One duty, used when linked. */
  fanPercent: string
  fanAPercent: string
  fanBPercent: string
}

export type FanPatchResult =
  | { ok: true; patch: MachineControlsPatch }
  | { ok: false; message: string }

export function buildFanPatch(draft: FanDraft): FanPatchResult {
  if (draft.linked) {
    const parsed = validateFanPercent(draft.fanPercent)
    if (!parsed.ok) return { ok: false, message: parsed.message }

    return { ok: true, patch: { fanLinked: true, fanPercent: parsed.value } }
  }

  const a = validateFanAPercent(draft.fanAPercent)
  if (!a.ok) return { ok: false, message: a.message }

  const b = validateFanBPercent(draft.fanBPercent)
  if (!b.ok) return { ok: false, message: b.message }

  return {
    ok: true,
    patch: {
      fanLinked: false,
      fanAPercent: a.value,
      fanBPercent: b.value,
      fanPercent: Math.max(a.value, b.value),
    },
  }
}

/** True when the draft differs from what the backend has saved. */
export function isFanDraftDirty(
  draft: FanDraft,
  saved: {
    fanLinked?: boolean | null
    fanPercent?: number | null
    fanAPercent?: number | null
    fanBPercent?: number | null
  } | null,
): boolean {
  if (!saved) return true

  const linked = saved.fanLinked ?? true
  if (draft.linked !== linked) return true

  const differs = (raw: string, value: number | null | undefined): boolean => {
    const text = raw.trim()
    if (text === '') return false
    return value == null || text !== String(value)
  }

  return draft.linked
    ? differs(draft.fanPercent, saved.fanPercent)
    : differs(draft.fanAPercent, saved.fanAPercent) || differs(draft.fanBPercent, saved.fanBPercent)
}
