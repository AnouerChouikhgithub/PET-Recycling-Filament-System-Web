import { describe, expect, it } from 'vitest'
import { buildSensors, buildSubsystems } from '../contexts/MachineContext'
import { fanPercentFrom } from '../lib/fanTelemetry'
import type { MachineDashboardView, MachineTelemetry } from '../types/api'

const NOW = new Date('2026-11-10T12:00:00.000Z').getTime()

function telemetry(overrides: Partial<MachineTelemetry> = {}): MachineTelemetry {
  return {
    id: 't1',
    machineId: 'm1',
    temperature: null,
    targetTemperature: null,
    heaterState: null,
    motorState: null,
    motorSpeed: null,
    fanState: null,
    fanSpeed: null,
    fanSpeedA: null,
    fanSpeedB: null,
    faultCode: null,
    fault: null,
    filamentSpeed: null,
    filamentDiameter: null,
    energyConsumption: null,
    extra: null,
    recordedAt: '2026-11-10T12:00:00+00:00',
    ...overrides,
  }
}

function view(overrides: Partial<MachineDashboardView> = {}): MachineDashboardView {
  return {
    id: 'm1',
    name: 'Test machine',
    identifier: 'test-1',
    status: 'idle',
    reportedStatus: 'idle',
    lastSeenAt: '2026-11-10T12:00:00+00:00',
    secondsSinceLastSeen: 5,
    createdAt: '2026-11-01T00:00:00+00:00',
    updatedAt: '2026-11-10T12:00:00+00:00',
    owner: 'u1',
    telemetry: telemetry(),
    activeSessionId: null,
    activeSession: null,
    recentTelemetry: [],
    recyclingTotals: { records: 0, inputGrams: null, outputGrams: null },
    ...overrides,
  }
}

describe('machine view telemetry honesty', () => {
  it('uses the percent contract for motor speed and never invents a fan reading', () => {
    const sensors = buildSensors(
      view({ telemetry: telemetry({ motorSpeed: 42, fanState: true }) }),
      260,
      NOW,
    )

    const motor = sensors.find((s) => s.id === 'motor')
    expect(motor?.unit).toBe('%')
    expect(motor?.min).toBe(0)
    expect(motor?.max).toBe(100)
    expect(motor?.value).toBe(42)

    // No fan percentage in this sample, so the row says so instead of inventing one.
    const fan = sensors.find((s) => s.id === 'fan')
    expect(fan?.value).toBeNull()
    expect(fan?.valueText).toBe('Not reported')
    expect(fan?.unit).toBe('%')
  })

  it('prefers the first-class fanSpeed channel over the legacy extra mirror', () => {
    expect(fanPercentFrom(telemetry({ fanSpeed: 80, extra: { fanPercent: 20 } }))).toBe(80)
    // The mirror is the fallback for samples/gateways that predate the column.
    expect(fanPercentFrom(telemetry({ fanSpeed: null, extra: { fanPercent: 20 } }))).toBe(20)
    // A broken first-class value does not hide a valid mirror.
    expect(fanPercentFrom(telemetry({ fanSpeed: 120, extra: { fanPercent: 20 } }))).toBe(20)
    expect(fanPercentFrom(telemetry({ fanSpeed: null, extra: null }))).toBeNull()
  })

  it('reports the applied fan speed the machine publishes', () => {
    const sample = telemetry({ fanState: true, extra: { fanPercent: 100 } })
    const sensors = buildSensors(
      view({
        telemetry: sample,
        recentTelemetry: [
          telemetry({ extra: { fanPercent: 50 } }),
          telemetry({ extra: { fanPercent: 100 } }),
        ],
      }),
      260,
      NOW,
    )

    const fan = sensors.find((s) => s.id === 'fan')
    expect(fan?.value).toBe(100)
    expect(fan?.valueText).toBeUndefined()
    expect(fan?.unit).toBe('%')
    expect(fan?.history).toEqual([50, 100])

    const cooling = buildSubsystems(view({ telemetry: sample }), NOW).find((s) => s.key === 'cooling')
    expect(cooling?.detail).toBe('100 % commanded · no tachometer, rotation not confirmed')
    expect(cooling?.state).toBe('on')
  })

  it('does not call a cold barrel "drifting" while the heater is off', () => {
    const sensors = buildSensors(
      view({ telemetry: telemetry({ temperature: 31.4, targetTemperature: 60, heaterState: false }) }),
      260,
      NOW,
    )

    const temp = sensors.find((s) => s.id === 'temp')
    expect(temp?.status).toBe('nominal')
    expect(temp?.statusLabel).toBe('Heater off')
  })

  it('marks the heater as faulted when the machine reports a latched error', () => {
    const subsystems = buildSubsystems(
      view({
        status: 'error',
        reportedStatus: 'error',
        telemetry: telemetry({ temperature: 210, targetTemperature: 60, heaterState: false }),
      }),
      NOW,
    )

    const heater = subsystems.find((s) => s.key === 'heater')
    expect(heater?.state).toBe('fault')
    expect(heater?.stateLabel).toBe('Fault latched')
    expect(heater?.detail).toBe('Fault latched — heater off until cleared')
  })

  it('never invents a fan percentage from fanState or a bad extra value', () => {
    const badExtras: Array<Record<string, unknown> | null> = [
      null,
      {},
      { fanPercent: 150 },
      { fanPercent: -1 },
      { fanPercent: '100' },
      { fanPercent: null },
    ]
    for (const extra of badExtras) {
      const sample = telemetry({ fanState: true, extra })
      expect(fanPercentFrom(sample)).toBeNull()
      expect(buildSensors(view({ telemetry: sample }), 260, NOW).find((s) => s.id === 'fan')?.value).toBeNull()
    }

    // fanState still reports the output, but the percentage stays unknown.
    const cooling = buildSubsystems(view({ telemetry: telemetry({ fanState: false }) }), NOW)
      .find((s) => s.key === 'cooling')
    expect(cooling?.state).toBe('off')
    expect(cooling?.detail).toBe('Fan duty not reported')
  })

  it('names fan A and fan B beside the max duty when they are reported apart', () => {
    const sample = telemetry({ fanSpeed: 80, fanSpeedA: 80, fanSpeedB: 45, fanState: true })
    const cooling = buildSubsystems(view({ telemetry: sample }), NOW).find((s) => s.key === 'cooling')

    expect(cooling?.detail).toBe(
      '80 % commanded (A 80 %, B 45 %) · no tachometer, rotation not confirmed',
    )
  })

  it('keeps an unreported motor speed unreported instead of 0 %', () => {
    const sensors = buildSensors(view(), 260, NOW)
    const motor = sensors.find((s) => s.id === 'motor')
    expect(motor?.value).toBeNull()

    const subsystems = buildSubsystems(view(), NOW)
    expect(subsystems.find((s) => s.key === 'motor')?.detail).toBe('Commanded rate not reported')
  })

  it('labels an open-loop motor as commanded and never claims it turns', () => {
    const sample = telemetry({ motorSpeed: 42, motorState: true })

    const motor = buildSensors(view({ telemetry: sample }), 260, NOW).find((s) => s.id === 'motor')
    expect(motor?.label).toBe('Motor Speed (commanded)')
    expect(motor?.statusLabel).toBe('Commanded')
    expect(motor?.statusTone).toBe('neutral')

    const subsystem = buildSubsystems(view({ telemetry: sample }), NOW).find((s) => s.key === 'motor')
    expect(subsystem?.detail).toBe('42 % commanded · open-loop, no feedback')
    expect(subsystem?.state).toBe('on')
    expect(subsystem?.stateLabel).toBe('Commanded on')

    // The A4988 is open-loop: no wording may assert motion or a live motor.
    const copy = `${motor?.label} ${motor?.statusLabel} ${subsystem?.detail} ${subsystem?.stateLabel}`
    expect(copy).not.toMatch(/applied|turning|connected|\bencoder\b/i)
  })

  it('keeps every unreported channel null instead of zero or off', () => {
    const sensors = buildSensors(view(), 260, NOW)
    expect(sensors.map((s) => s.value)).toEqual([null, null, null, null])
    expect(sensors.map((s) => s.target)).toEqual([null, null, null, null])

    const subsystems = buildSubsystems(view(), NOW)
    expect(subsystems.map((s) => s.state)).toEqual(['unknown', 'unknown', 'unknown', 'unknown'])
  })

  it('preserves explicit zero and false as reported values', () => {
    const sensors = buildSensors(
      view({
        telemetry: telemetry({
          temperature: 0,
          targetTemperature: 195,
          motorSpeed: 0,
          fanState: false,
          filamentSpeed: 0,
        }),
        recentTelemetry: [telemetry({ fanState: false, motorSpeed: 0 })],
      }),
      260,
      NOW,
    )

    expect(sensors[0].value).toBe(0)
    expect(sensors[1].value).toBe(0)
    expect(sensors[2].value).toBeNull()
    expect(sensors[3].value).toBe(0)
    expect(sensors[2].history).toEqual([])

    const subsystems = buildSubsystems(
      view({
        telemetry: telemetry({ heaterState: false, motorState: false, fanState: false }),
      }),
      NOW,
    )
    // Cooling now reports the Mega's applied fan output (false = off), so it is
    // no longer permanently "unknown".
    expect(subsystems.slice(0, 3).map((s) => s.state)).toEqual(['off', 'off', 'off'])
  })

  it('does not claim an active subsystem from stale offline telemetry', () => {
    const subsystems = buildSubsystems(
      view({
        status: 'offline',
        telemetry: telemetry({ heaterState: true, motorState: true, fanState: true }),
      }),
      NOW,
    )
    expect(subsystems.map((s) => s.state)).toEqual(['unknown', 'unknown', 'unknown', 'unknown'])
  })
})
