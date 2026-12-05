/**
 * Machine data context — backed by the Symfony API.
 *
 * Replaces the old client-side "digital twin" simulation. Data flow:
 *
 *   AuthProvider resolves → MachineProvider picks the last-selected machine,
 *   else the most recently seen one → GET /api/machines/{id}/dashboard (initial load)
 *   → realtimeService subscription (polling today, WebSocket later)
 *   → machine state updates pushed to all pages through useMachine()
 *
 * Session actions post commands to the backend guard (start/pause/resume/stop)
 * — the same interface pages already used, so screens keep their structure.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { ReactNode } from 'react'
import { machinesApi, sendMachineCommand } from '../api/machines'
import { realtimeService } from '../realtime/realtimeService'
import { useAuth } from './AuthContext'
import { describeTelemetryFreshness } from '../lib/telemetryFreshness'
import { fanPercentFrom } from '../lib/fanTelemetry'
import {
  persistMachineId,
  readStoredMachineId,
  resolveMachineId,
} from '../lib/machineSelection'
import type {
  Machine,
  MachineAlert,
  MachineCommandResult,
  MachineCommandType,
  MachineControls,
  MachineControlsPatch,
  MachineDashboardView,
  MachineTelemetry,
} from '../types/api'

/**
 * UI view model kept compatible with the existing pages (sensors/subsystems
 * cards). Derived from the API dashboard payload — never fabricated.
 */
interface MachineView {
  machine: Machine
  telemetry: MachineTelemetry | null
  /** oldest → newest recent samples */
  recentTelemetry: MachineTelemetry[]
  activeSession: MachineDashboardView['activeSession']
  recyclingTotals: MachineDashboardView['recyclingTotals']
  sensors: SensorReading[]
  subsystems: Subsystem[]
}

interface SensorReading {
  id: 'temp' | 'motor' | 'fan' | 'feed'
  label: string
  unit: string
  /** null means the machine did not report this channel — never render 0. */
  value: number | null
  /**
   * Display override for a channel with no honest numeric reading.
   * The gateway reports no fan speed, so that row says "Not reported" instead
   * of inventing a percentage.
   */
  valueText?: string
  /** null when no target was reported for this channel. */
  target: number | null
  status: 'nominal' | 'warning' | 'error'
  history: number[]
  min: number
  max: number
  decimals?: number
}

export interface Subsystem {
  key: 'heater' | 'motor' | 'cooling' | 'spooler'
  label: string
  detail: string
  /** unknown means the channel was absent or stale — never claim off. */
  state: 'on' | 'off' | 'fault' | 'unknown'
}

interface MachineCtx {
  machines: Machine[]
  selectedId: string | null
  view: MachineView | null
  loading: boolean
  error: string | null
  /** 'polling' until the realtime transport is deployed */
  realtimeMode: 'websocket' | 'polling'
  refresh: () => void
  selectMachine: (id: string) => void
  /** Sends a guarded command; throws ApiError on rejection. */
  sendCommand: (command: MachineCommandType, value?: number) => Promise<MachineCommandResult>
  /** Saved desired control state (fan / motor / heater target); null until loaded. */
  controls: MachineControls | null
  controlsSaving: boolean
  controlsError: string | null
  /** Persist a partial control change; resolves with the backend's new state. */
  saveControls: (patch: MachineControlsPatch) => Promise<MachineControls>
  hasMachines: boolean
  /** Alerts DERIVED from real machine state (never fabricated). */
  alerts: MachineAlert[]
  unreadAlerts: number
  markAlertRead: (id: string) => void
  markAllAlertsRead: () => void
}

const Ctx = createContext<MachineCtx | null>(null)

const deviation = (value: number, ref: number) =>
  Math.abs(value - ref) / Math.max(1, Math.abs(ref))

/** Build the sensor cards from fresh, reported telemetry and history. */
export function buildSensors(view: MachineDashboardView, maxTempC: number, now = Date.now()): SensorReading[] {
  const sample = view.telemetry
  const t = sample !== null && describeTelemetryFreshness(sample.recordedAt, now).label === 'fresh' ? sample : null

  const historyOf = (pick: (s: MachineTelemetry) => number | null): number[] =>
    view.recentTelemetry
      .filter((entry) => describeTelemetryFreshness(entry.recordedAt, now).label === 'fresh')
      .map(pick)
      .filter((v): v is number => v !== null)
      .slice(-24)

  const target = t?.targetTemperature ?? null
  const tempValue = t?.temperature ?? null
  const fanPercent = fanPercentFrom(t)
  const tempStatus: SensorReading['status'] =
    tempValue == null || target == null
      ? 'nominal'
      : deviation(tempValue, target) > 0.18
        ? 'error'
        : deviation(tempValue, target) > 0.09
          ? 'warning'
          : 'nominal'

  return [
    {
      id: 'temp',
      label: 'Extruder Temp',
      unit: '°C',
      value: tempValue,
      target,
      status: tempStatus,
      history: historyOf((s) => s.temperature),
      min: 0,
      max: maxTempC,
    },
    {
      id: 'motor',
      // setMotorSpeed and telemetry motorSpeed are PERCENT, 0-100.
      // 100 % = 2500 steps/s; only the ESP32 gateway converts to steps.
      label: 'Motor Speed',
      unit: '%',
      value: t?.motorSpeed ?? null,
      target: null,
      status: 'nominal',
      history: historyOf((s) => s.motorSpeed),
      min: 0,
      max: 100,
      decimals: 0,
    },
    {
      id: 'fan',
      // The Mega reports the APPLIED fan percentage in its T frame and the
      // gateway publishes it as fanSpeed (first-class, percent). fanState stays
      // a separate boolean, so a missing percentage is never inferred from it.
      label: 'Cooling Fan',
      unit: '%',
      value: fanPercent,
      valueText: fanPercent === null ? 'Not reported' : undefined,
      target: null,
      status: 'nominal',
      history: historyOf((s) => fanPercentFrom(s)),
      min: 0,
      max: 100,
    },
    {
      id: 'feed',
      label: 'Feed Rate',
      unit: 'mm/s',
      value: t?.filamentSpeed ?? null,
      target: null,
      status: 'nominal',
      history: historyOf((s) => s.filamentSpeed),
      min: 0,
      max: 6,
      decimals: 1,
    },
  ]
}

/** Derive subsystem tiles from the latest real telemetry (no fabrication). */
export function buildSubsystems(view: MachineDashboardView, now = Date.now()): Subsystem[] {
  const sample = view.telemetry
  const fresh = view.status !== 'offline'
    && sample !== null
    && describeTelemetryFreshness(sample.recordedAt, now).label === 'fresh'
  const t = fresh ? sample : null
  const fanPercent = fanPercentFrom(t)
  const reported = (value: boolean | null | undefined): 'on' | 'off' | 'unknown' =>
    !fresh || value == null ? 'unknown' : value ? 'on' : 'off'

  return [
    {
      key: 'heater',
      label: 'Heater',
      detail: view.status === 'offline'
        ? 'No fresh telemetry'
        : t == null
          ? 'No fresh telemetry'
          : t.targetTemperature != null
          ? `Target ${Math.round(t.targetTemperature)}°C`
          : 'Not reported',
      state: reported(t?.heaterState),
    },
    {
      key: 'motor',
      label: 'Extruder Motor',
      detail: view.status === 'offline' || t == null
        ? 'No fresh telemetry'
        : t.motorSpeed != null
          ? `${Math.round(t.motorSpeed)} % of full scale`
          : 'Not reported',
      state: reported(t?.motorState),
    },
    {
      key: 'cooling',
      label: 'Cooling',
      // fanState is the Mega's applied fan output; the percentage comes from
      // telemetry only, never from a command the app sent.
      detail: t == null
        ? 'No fresh telemetry'
        : fanPercent == null
          ? 'Fan speed not reported'
          : `Applied ${fanPercent} % at the Mega`,
      state: reported(t?.fanState),
    },
    {
      key: 'spooler',
      label: 'Spooler',
      detail: 'No spooler telemetry reported',
      // There is no spooler telemetry channel; a session is not proof of motion.
      state: 'unknown',
    },
  ]
}

export function MachineProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()

  const [machines, setMachines] = useState<Machine[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [dashboard, setDashboard] = useState<MachineDashboardView | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [controls, setControls] = useState<MachineControls | null>(null)
  const [controlsSaving, setControlsSaving] = useState(false)
  const [controlsError, setControlsError] = useState<string | null>(null)

  const selectedRef = useRef<string | null>(null)
  useEffect(() => {
    selectedRef.current = selectedId
  }, [selectedId])

  /** Saved controls are an independent resource: failing to load them must not
   *  break the dashboard, so this swallows its error and leaves the tiles blank. */
  const loadControls = useCallback(async (id: string): Promise<void> => {
    try {
      setControls(await machinesApi.controls(id))
    } catch {
      setControls(null)
    }
  }, [])

  /* -------- initial load: machine list + first dashboard -------- */
  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const list = await machinesApi.list()
      setMachines(list)
      if (list.length === 0) {
        setSelectedId(null)
        setDashboard(null)
        setControls(null)
        return
      }
      const id = resolveMachineId(list, selectedRef.current ?? readStoredMachineId())
      if (!id) {
        setSelectedId(null)
        setDashboard(null)
        setControls(null)
        return
      }
      setSelectedId(id)
      persistMachineId(id)
      const data = await machinesApi.dashboard(id)
      setDashboard(data)
      void loadControls(id)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setLoading(false)
    }
  }, [loadControls])

  /** Re-fetch the selected machine's dashboard (used by realtime + actions). */
  const refreshDashboard = useCallback((id: string): void => {
    machinesApi
      .dashboard(id)
      .then(setDashboard)
      .catch(() => {})
  }, [])

  useEffect(() => {
    void load()
    // Reload when the signed-in user changes; load() is stable.
  }, [user?.id, load])

  /* -------- realtime subscription (polling transport today) -------- */
  useEffect(() => {
    if (!selectedId) return
    const offTelemetry = realtimeService.onTelemetry((_telemetry, dash) => {
      setDashboard(dash)
    })
    realtimeService.subscribeToMachine(selectedId)
    return () => {
      offTelemetry()
      realtimeService.unsubscribe()
    }
  }, [selectedId])

  /* Control state carries the device ack and applied telemetry, so it has to
   * be re-read on the same cadence as the dashboard — otherwise a tile would
   * keep showing "pending" long after the machine acknowledged the command. */
  useEffect(() => {
    if (!selectedId) return
    const id = selectedId
    const timer = window.setInterval(() => {
      void loadControls(id)
    }, 5000)

    return () => window.clearInterval(timer)
  }, [selectedId, loadControls])

  const refresh = useCallback(() => {
    const id = selectedRef.current
    if (id) refreshDashboard(id)
  }, [refreshDashboard])

  const selectMachine = useCallback(
    (id: string) => {
      setSelectedId(id)
      persistMachineId(id)
      refreshDashboard(id)
      void loadControls(id)
    },
    [loadControls, refreshDashboard],
  )

  const saveControls = useCallback(
    async (patch: MachineControlsPatch): Promise<MachineControls> => {
      const id = selectedRef.current
      if (!id) throw new Error('No machine is selected.')
      setControlsSaving(true)
      setControlsError(null)
      try {
        const next = await machinesApi.saveControls(id, patch)
        setControls(next)
        return next
      } catch (err) {
        setControlsError((err as Error).message)
        throw err
      } finally {
        setControlsSaving(false)
      }
    },
    [],
  )

  const sendCommand = useCallback(
    async (command: MachineCommandType, value?: number): Promise<MachineCommandResult> => {
      const id = selectedRef.current
      if (!id) throw new Error('No machine is selected.')
      const result = await sendMachineCommand(id, command, value)
      refreshDashboard(id)
      return result
    },
    [refreshDashboard],
  )

  const view: MachineView | null = useMemo(() => {
    if (!dashboard) return null
    return {
      machine: dashboard,
      telemetry: dashboard.telemetry,
      recentTelemetry: dashboard.recentTelemetry,
      activeSession: dashboard.activeSession,
      recyclingTotals: dashboard.recyclingTotals,
      sensors: buildSensors(dashboard, 260),
      subsystems: buildSubsystems(dashboard),
    }
  }, [dashboard])

  /* -------- alerts derived from REAL machine state (never fabricated) -------- */
  const [readIds, setReadIds] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('3awedlou.alerts.read') ?? '[]') as string[]
    } catch {
      return []
    }
  })

  const [historyAlerts, setHistoryAlerts] = useState<MachineAlert[]>([])
  useEffect(() => {
    if (!selectedId) return
    let cancelled = false
    machinesApi
      .sessions(selectedId, { limit: 20 })
      .then((sessions) => {
        if (cancelled) return
        const failed = sessions
          .filter((s) => s.status === 'failed')
          .slice(0, 3)
          .map((s): MachineAlert => ({
            id: `session-failed-${s.id}`,
            severity: 'error',
            title: 'Session failed',
            message: s.notes ?? `A session started ${new Date(s.startedAt).toLocaleString()} ended unexpectedly.`,
            date: s.endedAt ?? s.startedAt,
            read: false,
          }))
        const completed = sessions.find((s) => "status" in s && s.status === 'completed')
        const completedAlert: MachineAlert | null = completed
          ? {
              id: `session-completed-${completed.id}`,
              severity: 'success',
              title: 'Last session completed',
              message:
                completed.materialOutput != null
                  ? `Filament output recorded: ${Math.round(completed.materialOutput)} g.`
                  : 'The run finished and was archived.',
              date: completed.endedAt ?? completed.startedAt,
              read: false,
            }
          : null
        setHistoryAlerts([...failed, ...(completedAlert ? [completedAlert] : [])])
      })
      .catch(() => {
        /* alerts are non-critical; failures stay silent */
      })
    return () => {
      cancelled = true
    }
  }, [selectedId, dashboard])

  const alerts = useMemo<MachineAlert[]>(() => {
    const derived: MachineAlert[] = []
    if (dashboard?.status === 'offline') {
      derived.push({
        id: 'machine-offline',
        severity: 'error',
        title: 'Machine offline',
        message: 'The machine has not reported recently. Check its Wi-Fi connection.',
        date: new Date().toISOString(),
        read: false,
      })
    }
    if (dashboard?.activeSession?.status === 'in_progress') {
        derived.push({
          id: 'session-running',
          severity: 'info',
          title: 'Session in progress',
          message: 'A recycling session is marked in progress. Confirm physical activity from fresh telemetry.',
          date: dashboard.activeSession.startedAt,
          read: false,
        })
    }
    return [...historyAlerts, ...derived].sort((a, b) => b.date.localeCompare(a.date))
  }, [dashboard, historyAlerts])

  const persistReadIds = (ids: string[]): void => {
    try {
      localStorage.setItem('3awedlou.alerts.read', JSON.stringify(ids))
    } catch {
      /* ignore */
    }
  }

  const markAlertRead = useCallback((id: string) => {
    setReadIds((ids) => {
      if (ids.includes(id)) return ids
      const next = [...ids, id]
      persistReadIds(next)
      return next
    })
  }, [])

  const markAllAlertsRead = useCallback(() => {
    setReadIds((ids) => {
      const next = Array.from(new Set([...ids, ...alerts.map((a) => a.id)]))
      persistReadIds(next)
      return next
    })
  }, [alerts])

  const alertsView = useMemo(
    () => alerts.map((a) => ({ ...a, read: readIds.includes(a.id) })),
    [alerts, readIds],
  )

  const value = useMemo(
    () => ({
      machines,
      selectedId,
      view,
      loading,
      error,
      realtimeMode: realtimeService.mode,
      refresh,
      selectMachine,
      sendCommand,
      controls,
      controlsSaving,
      controlsError,
      saveControls,
      hasMachines: machines.length > 0,
      alerts: alertsView,
      unreadAlerts: alertsView.filter((a) => !a.read).length,
      markAlertRead,
      markAllAlertsRead,
    }),
    [
      machines,
      selectedId,
      view,
      loading,
      error,
      refresh,
      selectMachine,
      sendCommand,
      controls,
      controlsSaving,
      controlsError,
      saveControls,
      alertsView,
      markAlertRead,
      markAllAlertsRead,
    ],
  )

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useMachine(): MachineCtx {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useMachine must be used within MachineProvider')
  return ctx
}
