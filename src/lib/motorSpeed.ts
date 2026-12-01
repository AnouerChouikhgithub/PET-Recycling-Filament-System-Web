/**
 * Motor speed contract (shared by web, mobile, backend and firmware).
 *
 * `setMotorSpeed` and telemetry `motorSpeed` are PERCENT, 0-100.
 * 100 % = 2500 steps/s; only the ESP32 gateway converts percent to steps.
 *
 * The firmware REJECTS a speed of 0 % — use `stop` or `pause` to halt the
 * motor. A 0 % command is reported as rejected by the UI, never silently
 * dropped and never sent as a "stop" on the user's behalf.
 */

export const MOTOR_SPEED_MIN_PERCENT = 1
export const MOTOR_SPEED_MAX_PERCENT = 100
/** Documented full scale; present for copy only — the web never converts. */
export const MOTOR_SPEED_FULL_SCALE_STEPS_PER_SECOND = 2500

export type MotorSpeedValidation =
  | { ok: true; value: number }
  | { ok: false; message: string }

/**
 * Validates what the operator typed. Whole percentages only: the command
 * carries a percent, not a step count, and the firmware has no sub-percent
 * resolution.
 */
export function validateMotorSpeedPercent(raw: string): MotorSpeedValidation {
  const text = raw.trim()

  if (text === '') {
    return { ok: false, message: `Enter a motor speed between ${MOTOR_SPEED_MIN_PERCENT} and ${MOTOR_SPEED_MAX_PERCENT} %.` }
  }

  if (!/^[+-]?\d+(\.\d+)?$/.test(text)) {
    return { ok: false, message: 'Motor speed must be a number between 1 and 100 %.' }
  }

  const value = Number(text)

  if (!Number.isInteger(value)) {
    return { ok: false, message: 'Motor speed must be a whole percentage (no decimals).' }
  }
  if (value === 0) {
    return {
      ok: false,
      message: 'A speed of 0 % is rejected by the firmware. Use Pause or Stop to halt the motor.',
    }
  }
  if (value < MOTOR_SPEED_MIN_PERCENT) {
    return { ok: false, message: `Motor speed cannot be below ${MOTOR_SPEED_MIN_PERCENT} %.` }
  }
  if (value > MOTOR_SPEED_MAX_PERCENT) {
    return { ok: false, message: `Motor speed cannot exceed ${MOTOR_SPEED_MAX_PERCENT} % (the firmware maximum).` }
  }

  return { ok: true, value }
}

/** Display helper: "42 %". Unreported stays the documented "Not reported". */
export function formatMotorSpeedPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'Not reported'
  return `${Math.round(value)} %`
}
