import { describe, expect, it } from 'vitest'
import {
  ACK_STALE_AFTER_SECONDS,
  COMMAND_TTL_SECONDS,
  describeDeviceAck,
  describeFault,
  isDraftDirty,
  setpointMismatch,
  telemetryBadge,
} from '../lib/machineHonesty'
import type { MachineControlAck } from '../types/api'

const NOW = new Date('2026-12-05T12:00:00.000Z').getTime()
const ago = (seconds: number): string => new Date(NOW - seconds * 1000).toISOString()

function ack(overrides: Partial<MachineControlAck> = {}): MachineControlAck {
  return {
    command: 'setTargetTemperature',
    value: 60,
    state: 'accepted',
    sentAt: ago(5),
    acknowledgedAt: ago(5),
    ...overrides,
  }
}

describe('setpoint mismatch (saved vs reported)', () => {
  it('is silent when the machine reports the saved target', () => {
    expect(setpointMismatch(60, 60)).toBeNull()
    expect(setpointMismatch(60, 60.6)).toBeNull()
  })

  it('reports a Mega restart that reset the target to its default', () => {
    expect(setpointMismatch(60, 245)).toEqual({ savedC: 60, reportedC: 245, deltaC: 185 })
    expect(setpointMismatch(245, 60)).toEqual({ savedC: 245, reportedC: 60, deltaC: -185 })
  })

  it('never invents a mismatch from a missing value', () => {
    expect(setpointMismatch(null, 245)).toBeNull()
    expect(setpointMismatch(60, null)).toBeNull()
    expect(setpointMismatch(undefined, undefined)).toBeNull()
    expect(setpointMismatch(Number.NaN, 60)).toBeNull()
  })
})

describe('device ack presentation', () => {
  it('always carries the age of an accepted ack', () => {
    const summary = describeDeviceAck(ack(), NOW)
    expect(summary.text).toBe('Device ack: setTargetTemperature 60 accepted · 5s ago.')
    expect(summary.stale).toBe(false)
  })

  it('marks an old accepted ack as stale, not current', () => {
    const summary = describeDeviceAck(ack({ acknowledgedAt: ago(3 * 24 * 3600) }), NOW)
    expect(summary.stale).toBe(true)
    expect(summary.text).toContain('3d ago')
    expect(summary.text).toContain('stale — not this session')
  })

  it('shows a rejection without inventing a reason', () => {
    const summary = describeDeviceAck(
      ack({ command: 'start', value: null, state: 'rejected', acknowledgedAt: ago(30) }),
      NOW,
    )
    expect(summary.rejected).toBe(true)
    expect(summary.text).toContain('rejected')
    expect(summary.text).toContain('returned no rejection reason')
  })

  it('shows the device rejection reason verbatim when the API carries one', () => {
    const summary = describeDeviceAck(
      ack({
        command: 'setFanA',
        value: 120,
        state: 'rejected',
        acknowledgedAt: ago(12),
        reason: 'value out of range',
      }),
      NOW,
    )
    expect(summary.rejected).toBe(true)
    expect(summary.text).toContain('setFanA 120 rejected')
    expect(summary.text).toContain('The device said: “value out of range”')
    expect(summary.text).toContain('12s ago')
  })

  it('stops saying "waiting" once the command TTL has passed', () => {
    const pending = ack({ command: 'setFan', value: 100, state: 'pending', acknowledgedAt: null })
    expect(describeDeviceAck(pending, NOW).text).toContain('waiting for the device ack')

    const expired = describeDeviceAck(
      { ...pending, sentAt: ago(COMMAND_TTL_SECONDS + 5) },
      NOW,
    )
    expect(expired.text).toContain('expired')
    expect(expired.text).toContain('will not be answered')
    expect(expired.stale).toBe(true)
  })

  it('has a neutral sentence when nothing was ever sent', () => {
    expect(describeDeviceAck(null, NOW)).toEqual({
      text: 'No command sent to the device yet.',
      rejected: false,
      stale: false,
    })
  })

  it('uses the telemetry stale boundary for acks', () => {
    const justUnder = describeDeviceAck(ack({ acknowledgedAt: ago(ACK_STALE_AFTER_SECONDS - 1) }), NOW)
    const justOver = describeDeviceAck(ack({ acknowledgedAt: ago(ACK_STALE_AFTER_SECONDS + 1) }), NOW)
    expect(justUnder.stale).toBe(false)
    expect(justOver.stale).toBe(true)
  })
})

describe('telemetry freshness badge', () => {
  it('only pulses when the sample is fresh', () => {
    expect(telemetryBadge(ago(5), NOW)).toEqual({ tone: 'success', label: 'Reporting · 5s ago', pulse: true })
    const stale = telemetryBadge(ago(300), NOW)
    expect(stale.tone).toBe('warning')
    expect(stale.pulse).toBe(false)
    expect(stale.label).toContain('Stale')
    expect(telemetryBadge(ago(3600), NOW).label).toContain('Very stale')
  })

  it('does not claim freshness without a sample', () => {
    expect(telemetryBadge(null, NOW)).toEqual({ tone: 'neutral', label: 'Age unknown', pulse: false })
    expect(telemetryBadge('not-a-date', NOW).tone).toBe('neutral')
  })
})

describe('fault code presentation', () => {
  it('names a reported code and its guidance from the backend table', () => {
    const fault = describeFault({
      faultCode: 4,
      fault: {
        code: 4,
        title: 'Thermal runaway',
        meaning: 'The barrel stayed more than 5 °C above the setpoint for 10 s.',
        safeUserActions: ['Switch the machine off and inspect the heater drive.'],
      },
    })

    expect(fault.state).toBe('reported')
    expect(fault.code).toBe(4)
    expect(fault.title).toBe('Thermal runaway')
    expect(fault.actions).toEqual(['Switch the machine off and inspect the heater drive.'])
  })

  it('keeps an explicit code 0 as the device\'s own "no fault" report', () => {
    const fault = describeFault({
      faultCode: 0,
      fault: {
        code: 0,
        title: 'No fault',
        meaning: 'No safety fault is latched.',
        safeUserActions: ['No action needed.'],
      },
    })

    expect(fault.state).toBe('none')
    expect(fault.code).toBe(0)
    expect(fault.title).toBe('No fault')
  })

  it('keeps a missing code "not reported" and never turns it into 0', () => {
    for (const sample of [{ faultCode: null, fault: null }, null, undefined]) {
      const fault = describeFault(sample)
      expect(fault.state).toBe('not_reported')
      expect(fault.code).toBeNull()
      expect(fault.title).toBe('Fault code not reported')
      expect(fault.meaning).toContain('not the same as code 0')
    }
  })

  it('does not invent text for a code the backend did not name', () => {
    const fault = describeFault({ faultCode: 9, fault: null })

    expect(fault.state).toBe('unknown')
    expect(fault.title).toBe('Fault code 9')
    expect(fault.meaning).toContain('will not invent')
    expect(fault.actions).toEqual([])
  })
})

describe('draft detection (edited but not applied)', () => {
  it('is dirty only when the typed value differs from the saved one', () => {
    expect(isDraftDirty('', 60)).toBe(false)
    expect(isDraftDirty('   ', 60)).toBe(false)
    expect(isDraftDirty('60', 60)).toBe(false)
    expect(isDraftDirty(' 60 ', 60)).toBe(false)
    expect(isDraftDirty('100', 60)).toBe(true)
    expect(isDraftDirty('100', null)).toBe(true)
  })
})
