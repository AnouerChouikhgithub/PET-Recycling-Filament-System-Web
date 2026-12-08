/**
 * Honest presentation of machine data on the Machine page.
 *
 * Everything here is derived from values the backend actually returned: saved
 * intent, telemetry, the stored device ack and the sample timestamp. Nothing
 * invents a measurement, a fresh acknowledgement or a fault code the contract
 * does not carry.
 */
import type { MachineControlAck, MachineTelemetry } from '../types/api'
import { describeTelemetryFreshness, formatAgeSeconds } from './telemetryFreshness'

/** Setpoints are whole °C; the Mega reads the barrel to 0.1 °C. */
export const SETPOINT_TOLERANCE_C = 1

/** Mirrors MQTT_COMMAND_TTL_SECONDS: after this window no ack can arrive. */
export const COMMAND_TTL_SECONDS = 30

/** A device ack older than the telemetry stale boundary is not "current". */
export const ACK_STALE_AFTER_SECONDS = 120

/**
 * Label for a sample whose temperature was rejected by the backend.
 *
 * When the Mega's thermistor input rails (open or shorted divider on A7) it
 * sends its -273.15 °C sentinel. `TelemetryProcessor` stores that as a missing
 * reading — temperature null plus `extra.sensorFault = true` — so the machine
 * stays connected while the value is genuinely absent. "Not reported" alone
 * would make a broken probe look like a channel the firmware never publishes.
 */
export const SENSOR_FAULT_VALUE_TEXT = 'Not reported — sensor fault'

/** True when the backend marked this sample as an unusable temperature reading. */
export function hasSensorFault(
  sample: { extra?: MachineTelemetry['extra'] } | null | undefined,
): boolean {
  const extra = sample?.extra
  if (!extra || typeof extra !== 'object') return false

  return extra.sensorFault === true
}

export interface SetpointMismatch {
  savedC: number
  reportedC: number
  deltaC: number
}

/**
 * The saved target and the target the machine reports differ by more than the
 * tolerance. The Mega resets its setpoint to DEFAULT_TARGET_C (245 °C) on
 * boot, so a silent mismatch is normally a restart.
 */
export function setpointMismatch(
  savedC: number | null | undefined,
  reportedC: number | null | undefined,
  toleranceC: number = SETPOINT_TOLERANCE_C,
): SetpointMismatch | null {
  if (typeof savedC !== 'number' || typeof reportedC !== 'number') return null
  if (!Number.isFinite(savedC) || !Number.isFinite(reportedC)) return null

  const deltaC = Math.round((reportedC - savedC) * 10) / 10

  return Math.abs(deltaC) <= toleranceC ? null : { savedC, reportedC, deltaC }
}

function secondsSince(iso: string | null | undefined, now: number): number | null {
  if (typeof iso !== 'string' || iso === '') return null
  const ms = new Date(iso).getTime()
  if (!Number.isFinite(ms)) return null

  return Math.max(0, Math.floor((now - ms) / 1000))
}

export interface FaultSummary {
  /**
   * reported = a non-zero latched code; none = the device's own code 0;
   * not_reported = no code on the sample; unknown = a code with no published
   * text (never guessed).
   */
  state: 'reported' | 'none' | 'not_reported' | 'unknown'
  code: number | null
  title: string
  meaning: string
  actions: string[]
}

/**
 * Describe the Mega fault code the backend exposed. The text comes from the
 * backend's table — this never invents a name or a cause. A missing code is
 * "not reported", which is not the same as code 0 ("no fault").
 */
export function describeFault(
  sample: (Pick<MachineTelemetry, 'faultCode' | 'fault'> & {
    extra?: MachineTelemetry['extra']
  }) | null | undefined,
): FaultSummary {
  if (!sample || sample.faultCode == null) {
    // The one cause the backend CAN name without a fault code: it rejected the
    // sample's temperature as an impossible reading (extra.sensorFault). That
    // is the Mega's open/shorted-divider sentinel, which latches SENSOR_FAULT
    // on the device, so the machine reports "error" with no code on the wire.
    if (hasSensorFault(sample)) {
      return {
        state: 'not_reported',
        code: null,
        title: 'Thermistor reading invalid (sensor fault)',
        meaning:
          'The Mega reported an impossible thermistor reading (open or shorted divider on A7) and latched a sensor fault, so this sample carries no temperature. The device sent no numeric fault code.',
        actions: [
          'Check the thermistor and its divider wiring at A7 (≈ 5 V at the divider node means open, ≈ 0 V means shorted).',
          'The latch opens only on the device side once the probe reads a plausible value; this app cannot clear it.',
        ],
      }
    }

    return {
      state: 'not_reported',
      code: null,
      title: 'Fault code not reported',
      meaning:
        'The device did not report a fault code. That is not the same as code 0 (no fault), so the cause cannot be named.',
      actions: [],
    }
  }

  const code = sample.faultCode
  const fault = sample.fault

  if (!fault || fault.code !== code) {
    return {
      state: 'unknown',
      code,
      title: `Fault code ${code}`,
      meaning: 'The backend published no name for this code, so this page will not invent one.',
      actions: [],
    }
  }

  return {
    state: code === 0 ? 'none' : 'reported',
    code,
    title: fault.title,
    meaning: fault.meaning,
    actions: fault.safeUserActions,
  }
}

export interface DeviceAckSummary {
  /** Sentence for the tile, always carrying the age of the ack. */
  text: string
  rejected: boolean
  /** True when this ack can no longer describe the machine's current state. */
  stale: boolean
}

/**
 * Describe the stored ack for one command type. The age is always shown,
 * a pending command stops saying "waiting" once the TTL has passed, and an
 * old accepted ack is flagged instead of reading like a fresh one.
 *
 * A device rejection shows that it was rejected; the firmware's numeric NACK
 * reason is not exposed by the API yet, so this never guesses a cause.
 */
export function describeDeviceAck(
  ack: MachineControlAck | null | undefined,
  now: number = Date.now(),
): DeviceAckSummary {
  if (!ack) return { text: 'No command sent to the device yet.', rejected: false, stale: false }

  const value = ack.value != null ? ` ${Math.round(ack.value)}` : ''
  const sentSeconds = secondsSince(ack.sentAt, now)
  const ackSeconds = secondsSince(ack.acknowledgedAt ?? ack.sentAt, now)
  const sentAge = sentSeconds === null ? null : formatAgeSeconds(sentSeconds)
  const ackAge = ackSeconds === null ? 'age unknown' : `${formatAgeSeconds(ackSeconds)} ago`
  const ackStale = ackSeconds !== null && ackSeconds > ACK_STALE_AFTER_SECONDS

  if (ack.state === 'accepted') {
    return {
      text: `Device ack: ${ack.command}${value} accepted · ${ackAge}${ackStale ? ' (stale — not this session)' : ''}.`,
      rejected: false,
      stale: ackStale,
    }
  }

  if (ack.state === 'rejected') {
    // The device's own text is shown when the backend carries it. When it does
    // not, say that — never guess a cause.
    const reason =
      typeof ack.reason === 'string' && ack.reason.trim() !== ''
        ? `The device said: “${ack.reason.trim()}” · ${ackAge}.`
        : `The API returned no rejection reason for this command · ${ackAge}.`

    return {
      text: `Device ack: ${ack.command}${value} rejected. ${reason}`,
      rejected: true,
      stale: ackStale,
    }
  }

  if (sentSeconds !== null && sentSeconds > COMMAND_TTL_SECONDS) {
    return {
      text: `No device ack for ${ack.command}${value} — the command expired ${sentAge} ago (${COMMAND_TTL_SECONDS} s window) and will not be answered.`,
      rejected: false,
      stale: true,
    }
  }

  return {
    text: `Sent ${ack.command}${value}${sentAge ? ` ${sentAge} ago` : ''}, waiting for the device ack.`,
    rejected: false,
    stale: false,
  }
}

export type TelemetryBadgeTone = 'success' | 'warning' | 'neutral'

export interface TelemetryBadgeState {
  tone: TelemetryBadgeTone
  label: string
  pulse: boolean
}

/**
 * Badge for the "Live Sensor Readings" card. A sample older than the backend's
 * own staleness boundaries is never shown as live reporting.
 */
export function telemetryBadge(
  recordedAt: string | null | undefined,
  now: number = Date.now(),
): TelemetryBadgeState {
  const { label, ageSeconds } = describeTelemetryFreshness(recordedAt, now)
  const age = ageSeconds === null ? 'age unknown' : `${formatAgeSeconds(ageSeconds)} ago`

  switch (label) {
    case 'fresh':
      return { tone: 'success', label: `Reporting · ${age}`, pulse: true }
    case 'stale':
      return { tone: 'warning', label: `Stale · ${age}`, pulse: false }
    case 'very_stale':
      return { tone: 'warning', label: `Very stale · ${age}`, pulse: false }
    default:
      return { tone: 'neutral', label: 'Age unknown', pulse: false }
  }
}

/**
 * True when the number in the input is not the value the backend has saved.
 * An empty field is not an edit (nothing to lose).
 */
export function isDraftDirty(raw: string, saved: number | null | undefined): boolean {
  const text = raw.trim()
  if (text === '') return false

  return saved == null || text !== String(saved)
}
