/**
 * Command feedback states (web) — from real API responses only.
 *
 * What the backend actually returns (backend README, "Commands"):
 *   - 202 `MachineCommandResult`: accepted, delivery, deviceAcknowledged,
 *     commandId, sentAt, expiresAt.
 *   - `422 VALIDATION_FAILED` when the guard or a range check rejects it,
 *     with per-field `details`.
 *   - `503 MQTT_UNAVAILABLE` when the broker publish fails.
 *   - status 0 / `NETWORK_ERROR` when nothing answers at all.
 *
 * A DEVICE rejection is an MQTT `command_ack` (`accepted: false` + firmware
 * `reason`) stored on the audit row (`acknowledged_at` / `ack_status`). No HTTP
 * endpoint exposes that row, and the immediate 202 always says
 * `deviceAcknowledged: false`, so a later acknowledgement — or a device
 * rejection — is NOT observable from this client. Nothing here invents one:
 * `acknowledged` is rendered only when the API itself reports it.
 */
import { ApiError } from '../api/client'
import { commandDeliveryMessage } from './commandDelivery'
import type { MachineCommandResult } from '../types/api'

export type CommandPhase =
  | 'sending'
  | 'published'
  | 'queued_not_sent'
  | 'acknowledged'
  | 'rejected'
  | 'no_answer'

export type CommandTone = 'info' | 'success' | 'warning' | 'danger'

export interface CommandFeedback {
  phase: CommandPhase
  title: string
  detail: string
  tone: CommandTone
  /** Audit-row correlation id from the 202 — the id a device ack would reference. */
  commandId?: string
  /** Backend `details` (422) message or the backend's own rejection reason, verbatim. */
  reason?: string
}

/** Shown wherever a command is sent: the missing ack channel is stated, not hidden. */
export const COMMAND_ACK_NOT_OBSERVABLE =
  'A later device acknowledgement cannot be observed from here: the 202 response always reports deviceAcknowledged: false and no API endpoint returns the audit row. Confirm the result from fresh telemetry.'

export const FAN_SPEED_NOT_REPORTED =
  'Fan control (setFan, 0–100 %) reaches the Mega, but the gateway reports no fan speed, so the applied speed cannot be confirmed here. The Mega keeps a safety floor: 100 % unless the machine is idle and cold, and never below 20 % while running.'

export const SENDING_FEEDBACK: CommandFeedback = {
  phase: 'sending',
  title: 'Sending…',
  detail: 'The command is on its way to the backend. Nothing has reached the machine yet.',
  tone: 'info',
}

/** Feedback for a 202 body. Broker acceptance is never execution. */
export function feedbackFromResult(
  result: Pick<MachineCommandResult, 'delivery' | 'deviceAcknowledged' | 'commandId'>,
): CommandFeedback {
  const detail = commandDeliveryMessage(result)

  if (result.deviceAcknowledged) {
    return {
      phase: 'acknowledged',
      title: 'Acknowledged by the device',
      detail,
      tone: 'success',
      commandId: result.commandId,
    }
  }

  if (result.delivery === 'buffered_not_sent') {
    return {
      phase: 'queued_not_sent',
      title: 'Queued, not sent',
      detail,
      tone: 'warning',
      commandId: result.commandId,
    }
  }

  return {
    phase: 'published',
    title: 'Published to the broker',
    detail,
    tone: 'info',
    commandId: result.commandId,
  }
}

function detailsReason(details?: Record<string, string[]>): string | undefined {
  if (!details) return undefined
  const messages = Object.values(details).flat().filter((m) => typeof m === 'string' && m !== '')
  return messages.length > 0 ? messages.join(' ') : undefined
}

/**
 * Feedback for a failed POST. A 4xx/5xx with a body is a REJECTION (the backend
 * said no, and its reason is shown verbatim); a transport failure means no
 * answer was received at all.
 */
export function feedbackFromFailure(error: unknown): CommandFeedback {
  if (error instanceof ApiError) {
    if (error.status === 0 || error.code === 'NETWORK_ERROR') {
      return {
        phase: 'no_answer',
        title: 'No answer',
        detail: `${error.message} The command may or may not have been received — check fresh telemetry before resending.`,
        tone: 'danger',
      }
    }

    if (error.code === 'BAD_RESPONSE') {
      return {
        phase: 'no_answer',
        title: 'No usable answer',
        detail: `${error.message} The outcome of this command is unknown — check fresh telemetry before resending.`,
        tone: 'danger',
      }
    }

    const reason = detailsReason(error.details)
    return {
      phase: 'rejected',
      title: 'Rejected',
      detail: reason ?? error.message,
      tone: 'danger',
      reason: reason ?? error.message,
    }
  }

  const message = error instanceof Error ? error.message : String(error)
  return {
    phase: 'no_answer',
    title: 'No answer',
    detail: `${message} The outcome of this command is unknown.`,
    tone: 'danger',
  }
}

/**
 * True when a rejection reason is about the fan channel: the command exists but
 * its applied speed is not reported, so the rejection must be explained rather
 * than shown as a bare error.
 * Matches the contract's `setFan` command name as well as the plain word.
 */
export function mentionsFan(reason: string | undefined): boolean {
  return /\bsetFan\b|\bfan\b/i.test(reason ?? '')
}
