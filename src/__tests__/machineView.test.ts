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
    expect(cooling?.detail).toBe('Applied 100 % at the Mega')
    expect(cooling?.state).toBe('on')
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
    expect(cooling?.detail).toBe('Fan speed not reported')
  })

  it('keeps an unreported motor speed unreported instead of 0 %', () => {
    const sensors = buildSensors(view(), 260, NOW)
    const motor = sensors.find((s) => s.id === 'motor')
    expect(motor?.value).toBeNull()

    const subsystems = buildSubsystems(view(), NOW)
    expect(subsystems.find((s) => s.key === 'motor')?.detail).toBe('Not reported')
  })

  it('describes a reported motor speed as a percentage of full scale', () => {
    const subsystems = buildSubsystems(view({ telemetry: telemetry({ motorSpeed: 42 }) }), NOW)
    expect(subsystems.find((s) => s.key === 'motor')?.detail).toBe('42 % of full scale')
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
