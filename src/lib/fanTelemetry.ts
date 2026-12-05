/**
 * Applied cooling-fan speed reported by the machine.
 *
 * `fanSpeed` is the first-class channel (percent 0-100, stored by the backend).
 * For one release the gateway also mirrors it into `extra.fanPercent`; older
 * samples and older firmware only have the mirror, so that is the fallback.
 *
 * An absent, out-of-range or non-numeric value means "not reported" — never
 * 0 %, and never a value derived from `fanState`.
 */
import type { MachineTelemetry } from '../types/api'

const FAN_EXTRA_KEY = 'fanPercent'

function normalise(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null
  if (raw < 0 || raw > 100) return null
  return Math.round(raw)
}

export function fanPercentFrom(telemetry: MachineTelemetry | null | undefined): number | null {
  if (!telemetry) return null

  const firstClass = normalise(telemetry.fanSpeed)
  if (firstClass !== null) return firstClass

  const extra = telemetry.extra
  if (extra === null || typeof extra !== 'object') return null
  return normalise((extra as Record<string, unknown>)[FAN_EXTRA_KEY])
}
