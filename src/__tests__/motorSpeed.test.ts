import { describe, expect, it } from 'vitest'
import {
  MOTOR_SPEED_FULL_SCALE_STEPS_PER_SECOND,
  MOTOR_SPEED_MAX_PERCENT,
  MOTOR_SPEED_MIN_PERCENT,
  formatMotorSpeedPercent,
  validateMotorSpeedPercent,
} from '../lib/motorSpeed'

describe('motor speed is percent (1-100)', () => {
  it('documents full scale as 2500 steps/s', () => {
    expect(MOTOR_SPEED_FULL_SCALE_STEPS_PER_SECOND).toBe(2500)
    expect(MOTOR_SPEED_MIN_PERCENT).toBe(1)
    expect(MOTOR_SPEED_MAX_PERCENT).toBe(100)
  })

  it('accepts the documented integer range', () => {
    expect(validateMotorSpeedPercent('1')).toEqual({ ok: true, value: 1 })
    expect(validateMotorSpeedPercent('42')).toEqual({ ok: true, value: 42 })
    expect(validateMotorSpeedPercent(' 100 ')).toEqual({ ok: true, value: 100 })
  })

  it('reports 0 % as rejected by the firmware instead of sending a stop', () => {
    const result = validateMotorSpeedPercent('0')
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.message).toContain('rejected by the firmware')
      expect(result.message).toContain('Pause or Stop')
    }
  })

  it('rejects out-of-range values', () => {
    expect(validateMotorSpeedPercent('101').ok).toBe(false)
    expect(validateMotorSpeedPercent('-1').ok).toBe(false)
  })

  it('rejects empty and non-numeric input', () => {
    expect(validateMotorSpeedPercent('').ok).toBe(false)
    expect(validateMotorSpeedPercent('   ').ok).toBe(false)
    expect(validateMotorSpeedPercent('fast').ok).toBe(false)
  })

  it('rejects decimals because the command carries whole percent', () => {
    const result = validateMotorSpeedPercent('42.5')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.message).toContain('whole percentage')
  })

  it('formats a percent reading and keeps an unreported value unreported', () => {
    expect(formatMotorSpeedPercent(42)).toBe('42 %')
    expect(formatMotorSpeedPercent(0)).toBe('0 %')
    expect(formatMotorSpeedPercent(null)).toBe('Not reported')
    expect(formatMotorSpeedPercent(undefined)).toBe('Not reported')
  })
})
