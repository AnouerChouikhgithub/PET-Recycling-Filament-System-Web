import { describe, expect, it } from 'vitest'
import { buildSensors, buildSubsystems } from '../contexts/MachineContext'
import {
  SENSOR_FAULT_VALUE_TEXT,
  describeFault,
  hasSensorFault,
} from '../lib/machineHonesty'
import type { MachineDashboardView, MachineTelemetry } from '../types/api'

const NOW = new Date('2026-11-10T12:00:00.000Z').getTime()

function telemetry(overrides: Partial<MachineTelemetry> = {}): MachineTelemetry {
  return {
    id: 't1',
    machineId: 'm1',
    temperature: null,
    targetTemperature: 245,
    heaterState: false,
    motorState: false,
    motorSpeed: 0,
    fanState: true,
    fanSpeed: 100,
    fanSpeedA: 100,
    fanSpeedB: 100,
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
    status: 'error',
    reportedStatus: 'error',
    lastSeenAt: '2026-11-10T12:00:00+00:00',
    secondsSinceLastSeen: 1,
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

/** The shape the backend stores when the Mega sends its -273.15 °C sentinel. */
const sensorFaultSample = telemetry({
  temperature: null,
  extra: { fanPercent: 100, sensorFault: true },
})

describe('sensor-fault telemetry labelling', () => {
  it('labels a rejected thermistor reading instead of a bare "Not reported"', () => {
    const sensors = buildSensors(view({ telemetry: sensorFaultSample }), 260, NOW)
    const temp = sensors.find((s) => s.id === 'temp')

    // The value stays missing — no number is invented for a dead probe.
    expect(temp?.value).toBeNull()
    expect(temp?.valueText).toBe(SENSOR_FAULT_VALUE_TEXT)
    expect(temp?.statusLabel).toBe('Sensor fault')
    expect(temp?.statusTone).toBe('danger')
    expect(temp?.status).toBe('error')
  })

  it('keeps the plain channel wording when nothing was reported and no fault was flagged', () => {
    const sensors = buildSensors(
      view({ telemetry: telemetry({ temperature: null, extra: { fanPercent: 100 } }) }),
      260,
      NOW,
    )
    const temp = sensors.find((s) => s.id === 'temp')

    expect(temp?.value).toBeNull()
    expect(temp?.valueText).toBeUndefined()
    // The heater is off in this sample, so the row keeps its existing wording;
    // the point is that nothing claims a sensor fault.
    expect(temp?.statusLabel).not.toBe('Sensor fault')
    expect(temp?.statusTone).toBe('neutral')
  })

  it('names the sensor fault on the heater tile', () => {
    const heater = buildSubsystems(view({ telemetry: sensorFaultSample }), NOW).find(
      (s) => s.key === 'heater',
    )

    expect(heater?.state).toBe('fault')
    expect(heater?.detail).toBe('Sensor fault — no valid reading; heater off')
  })

  it('describes the cause when the fault code is missing but the reading was rejected', () => {
    const fault = describeFault(sensorFaultSample)

    expect(fault.state).toBe('not_reported')
    expect(fault.code).toBeNull()
    expect(fault.title).toBe('Thermistor reading invalid (sensor fault)')
    expect(fault.actions.length).toBeGreaterThan(0)
  })

  it('still says "not reported" when there is no sensor-fault flag', () => {
    const fault = describeFault(telemetry({ temperature: null, extra: { fanPercent: 100 } }))

    expect(fault.state).toBe('not_reported')
    expect(fault.title).toBe('Fault code not reported')
  })

  it('only trusts a real boolean flag', () => {
    expect(hasSensorFault(sensorFaultSample)).toBe(true)
    expect(hasSensorFault(telemetry({ extra: null }))).toBe(false)
    // A string from a sloppy payload is not the flag the backend sets.
        expect(hasSensorFault(telemetry({ extra: { sensorFault: 'true' } }))).toBe(false)
  })
})
