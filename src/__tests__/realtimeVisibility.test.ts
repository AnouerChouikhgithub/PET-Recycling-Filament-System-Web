/**
 * Realtime polling lifecycle (BUGS-TO-FIX F12 + the 3 s contract cadence).
 *
 * The dashboard polls every 3 s. A hidden tab does no work and shows current
 * numbers the moment it is visible again. A failing request backs off instead
 * of retrying every 3 s forever.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { dashboard } = vi.hoisted(() => ({ dashboard: vi.fn() }))

vi.mock('../api/machines', () => ({ machinesApi: { dashboard } }))

import { RealtimeService, realtimeService } from '../realtime/realtimeService'

function setHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', { configurable: true, value: hidden })
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: hidden ? 'hidden' : 'visible',
  })
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('realtimeService polling vs tab visibility', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    dashboard.mockReset()
    dashboard.mockResolvedValue({ telemetry: null })
    setHidden(false)
  })

  afterEach(() => {
    realtimeService.unsubscribe()
    vi.useRealTimers()
  })

  it('refreshes immediately and then every 3s while the tab is visible', async () => {
    realtimeService.subscribeToMachine('m-visible')
    await vi.advanceTimersByTimeAsync(0)
    expect(dashboard).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(3_000)
    expect(dashboard).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(3_000)
    expect(dashboard).toHaveBeenCalledTimes(3)
  })

  it('does no work while hidden and refreshes the moment the tab is shown again', async () => {
    setHidden(true)
    realtimeService.subscribeToMachine('m-hidden')

    expect(realtimeService.isRunning).toBe(true)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(dashboard).not.toHaveBeenCalled()

    setHidden(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(dashboard).toHaveBeenCalledTimes(1)

    setHidden(true)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(dashboard).toHaveBeenCalledTimes(1)
  })

  it('resumes the 3s cadence after the tab is shown again', async () => {
    realtimeService.subscribeToMachine('m-cycle')
    await vi.advanceTimersByTimeAsync(0)

    setHidden(true)
    setHidden(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(dashboard).toHaveBeenCalledTimes(2) // initial + immediate refresh on return

    await vi.advanceTimersByTimeAsync(3_000)
    expect(dashboard).toHaveBeenCalledTimes(3)
  })

  it('keeps polling when a realtime URL is configured but no socket exists', async () => {
    const configured = new RealtimeService('ws://127.0.0.1:8080/ws')

    expect(configured.mode).toBe('polling')
    expect(configured.hasConfiguredSocketUrl).toBe(true)

    configured.subscribeToMachine('m-configured')
    await vi.advanceTimersByTimeAsync(0)
    expect(dashboard).toHaveBeenCalledTimes(1)

    configured.unsubscribe()
  })

  it('backs off on errors and returns to 3s after the first success', async () => {
    dashboard
      .mockRejectedValueOnce(new Error('network'))
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValue({ telemetry: null })

    realtimeService.subscribeToMachine('m-backoff')
    await vi.advanceTimersByTimeAsync(0)
    expect(dashboard).toHaveBeenCalledTimes(1)

    // First failure doubles the wait to 6 s, not 3 s.
    await vi.advanceTimersByTimeAsync(3_000)
    expect(dashboard).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(dashboard).toHaveBeenCalledTimes(2) // t = 6 s

    // Second failure waits 12 s.
    await vi.advanceTimersByTimeAsync(11_999)
    expect(dashboard).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(dashboard).toHaveBeenCalledTimes(3) // t = 18 s, success

    await vi.advanceTimersByTimeAsync(3_000)
    expect(dashboard).toHaveBeenCalledTimes(4)
  })
})
