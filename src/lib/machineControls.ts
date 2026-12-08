/**
 * Machine control contract (web, mobile and backend).
 *
 * These are DESIRED setpoints saved through PUT /api/machines/{id}/controls.
 * Saving also dispatches the matching guarded command; the applied values
 * shown next to each tile come from telemetry and the device's command_ack,
 * never from the click.
 *
 * Ranges mirror the firmware (mega-controller/config.h): a PET setpoint is
 * settable from 20 °C to 260 °C, fan duty is the same 0–100 % scale `setFan`
 * uses, and stepper speed is percent of full scale (100 % = 2500 steps/s).
 * 0 % is not a commandable speed — the firmware rejects it — so the slowest
 * commandable speed is 1 %.
 */

export const TARGET_TEMPERATURE_MIN_C = 20
export const TARGET_TEMPERATURE_MAX_C = 260

/** Applied by the backend when the heater is switched on with no target set. */
export const DEFAULT_TARGET_TEMPERATURE_C = 245

export const FAN_MIN_PERCENT = 0
export const FAN_MAX_PERCENT = 100

export const MOTOR_SPEED_MIN_PERCENT = 1
export const MOTOR_SPEED_MAX_PERCENT = 100

/** Applied by the backend when the motor is switched on with no speed set. */
export const DEFAULT_MOTOR_SPEED_PERCENT = 50

export type ControlValueValidation =
  | { ok: true; value: number }
  | { ok: false; message: string }

interface WholeNumberRange {
  min: number
  max: number
  /** Sentence subject, e.g. "The fan duty". */
  subject: string
  unit: string
}

/** Whole values only — the firmware has no sub-unit resolution for any of these. */
function validateWholeNumber(raw: string, { min, max, subject, unit }: WholeNumberRange): ControlValueValidation {
  const text = raw.trim()

  if (text === '') {
    return { ok: false, message: `Enter ${subject.replace(/^The /, 'a value for the ')} between ${min} and ${max} ${unit}.` }
  }
  if (!/^[+-]?\d+(\.\d+)?$/.test(text)) {
    return { ok: false, message: `${subject} must be a number between ${min} and ${max} ${unit}.` }
  }

  const value = Number(text)

  if (!Number.isInteger(value)) {
    return { ok: false, message: `${subject} must be a whole number.` }
  }
  if (value < min || value > max) {
    return { ok: false, message: `${subject} must be between ${min} and ${max} ${unit}.` }
  }

  return { ok: true, value }
}

export function validateTargetTemperature(raw: string): ControlValueValidation {
  return validateWholeNumber(raw, { min: TARGET_TEMPERATURE_MIN_C, max: TARGET_TEMPERATURE_MAX_C, subject: 'The target', unit: '°C' })
}

export function validateFanPercent(raw: string): ControlValueValidation {
  return validateWholeNumber(raw, { min: FAN_MIN_PERCENT, max: FAN_MAX_PERCENT, subject: 'The fan duty', unit: '%' })
}

/** Fan A alone, when "Speed applies to both fans" is unchecked. */
export function validateFanAPercent(raw: string): ControlValueValidation {
  return validateWholeNumber(raw, { min: FAN_MIN_PERCENT, max: FAN_MAX_PERCENT, subject: 'The fan A duty', unit: '%' })
}

/** Fan B alone, when "Speed applies to both fans" is unchecked. */
export function validateFanBPercent(raw: string): ControlValueValidation {
  return validateWholeNumber(raw, { min: FAN_MIN_PERCENT, max: FAN_MAX_PERCENT, subject: 'The fan B duty', unit: '%' })
}

export function validateMotorSpeed(raw: string): ControlValueValidation {
  return validateWholeNumber(raw, {
    min: MOTOR_SPEED_MIN_PERCENT,
    max: MOTOR_SPEED_MAX_PERCENT,
    subject: 'The motor speed',
    unit: '%',
  })
}
