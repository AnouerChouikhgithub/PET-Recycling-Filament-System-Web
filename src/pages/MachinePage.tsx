import { useEffect, useRef, useState } from 'react'
import {
  ActivityIcon,
  CpuIcon,
  FanIcon,
  InfoIcon,
  LinkIcon,
  PauseIcon,
  PlayIcon,
  SpoolIcon,
  StopIcon,
  ThermometerIcon,
  WarningIcon,
  CheckCircleIcon,
  CpuIcon as MotorIcon,
} from '../components/icons'
import { Card, CardHeader } from '../components/ui/Card'
import { StatusBadge } from '../components/ui/StatusBadge'
import { Button } from '../components/ui/Button'
import { PageHeader, ConnPill } from '../components/layout/PageHeader'
import { useMachine } from '../contexts/MachineContext'
import { useToast } from '../contexts/ToastContext'
import { timeAgo } from '../lib/format'
import { feedbackFromFailure, feedbackFromResult } from '../lib/commandFeedback'
import {
  describeDeviceAck,
  describeFault,
  isDraftDirty,
  setpointMismatch,
  telemetryBadge,
} from '../lib/machineHonesty'
import {
  FAN_MAX_PERCENT,
  FAN_MIN_PERCENT,
  MOTOR_SPEED_MAX_PERCENT,
  MOTOR_SPEED_MIN_PERCENT,
  TARGET_TEMPERATURE_MAX_C,
  TARGET_TEMPERATURE_MIN_C,
  validateMotorSpeed,
  validateTargetTemperature,
} from '../lib/machineControls'
import { buildFanPatch, isFanDraftDirty } from '../lib/fanControl'
import type { MachineCommandType, MachineControls, MachineControlsPatch } from '../types/api'

const SUB_ICON = {
  heater: ThermometerIcon,
  motor: MotorIcon,
  cooling: FanIcon,
  spooler: SpoolIcon,
}

export function MachinePage() {
  const {
    view,
    loading,
    error,
    alerts,
    realtimeMode,
    sendCommand,
    controls,
    controlsSaving,
    controlsError,
    saveControls,
    selectedId,
  } = useMachine()
  const toast = useToast()

  const [confirmStop, setConfirmStop] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [targetInput, setTargetInput] = useState('')
  const [targetError, setTargetError] = useState<string | null>(null)
  /** "Speed applies to both fans" — one duty, or fan A and fan B apart. */
  const [fanLinked, setFanLinked] = useState(true)
  const [fanInput, setFanInput] = useState('')
  const [fanAInput, setFanAInput] = useState('')
  const [fanBInput, setFanBInput] = useState('')
  const [fanError, setFanError] = useState<string | null>(null)
  const [speedInput, setSpeedInput] = useState('')
  const [speedError, setSpeedError] = useState<string | null>(null)
  const [pendingControl, setPendingControl] = useState<string | null>(null)

  const machine = view?.machine
  const telemetry = view?.telemetry ?? null
  const activeSession = view?.activeSession ?? null
  const connected = machine ? machine.status !== 'offline' : false

  /**
   * One guarded command: sending → published / queued, or rejected / no answer.
   * Broker acceptance is never shown as execution.
   */
  const sendGuarded = async (label: string, command: MachineCommandType, value?: number) => {
    setBusy(label)
    try {
      const result = await sendCommand(command, value)
      const next = feedbackFromResult(result)
      // Only a real acknowledgement gets a success toast; publication is informational.
      toast.push(next.tone === 'danger' ? 'error' : next.tone === 'success' ? 'success' : 'info', next.title, next.detail)
    } catch (err) {
      const next = feedbackFromFailure(err)
      toast.push('error', next.title, next.detail)
    } finally {
      setBusy(null)
    }
  }

  /* Saved controls are drawn from the backend response, never from local "sent" state. */
  useEffect(() => {
    if (controls?.targetTemperatureC != null) setTargetInput(String(controls.targetTemperatureC))
  }, [controls?.targetTemperatureC])

  /* The fans follow the saved mode: one duty when linked, A and B apart when
   * not. The values refresh from every poll, so the tile never shows a save
   * the backend has already replaced. */
  useEffect(() => {
    if (controls) setFanLinked(controls.fanLinked ?? true)
  }, [controls?.fanLinked])

  useEffect(() => {
    if (controls?.fanLinked === false) return
    if (controls?.fanPercent != null) setFanInput(String(controls.fanPercent))
  }, [controls?.fanLinked, controls?.fanPercent])

  useEffect(() => {
    if (controls?.fanLinked !== false) return
    if (controls.fanAPercent != null) setFanAInput(String(controls.fanAPercent))
    if (controls.fanBPercent != null) setFanBInput(String(controls.fanBPercent))
  }, [controls?.fanLinked, controls?.fanAPercent, controls?.fanBPercent])

  useEffect(() => {
    if (controls?.motorSpeed != null) setSpeedInput(String(controls.motorSpeed))
  }, [controls?.motorSpeed])

  /* A different machine must never inherit the previous machine's typed values. */
  useEffect(() => {
    setTargetInput('')
    setFanInput('')
    setFanAInput('')
    setFanBInput('')
    setFanLinked(true)
    setSpeedInput('')
    setTargetError(null)
    setFanError(null)
    setSpeedError(null)
  }, [selectedId])

  /* An edited value that was never applied is visible and survives a reload prompt. */
  const targetDirty = isDraftDirty(targetInput, controls?.targetTemperatureC)
  const fanDraft = { linked: fanLinked, fanPercent: fanInput, fanAPercent: fanAInput, fanBPercent: fanBInput }
  const fanDirty = isFanDraftDirty(fanDraft, controls)
  const speedDirty = isDraftDirty(speedInput, controls?.motorSpeed)
  useEffect(() => {
    if (!targetDirty && !fanDirty && !speedDirty) return
    const warn = (event: BeforeUnloadEvent): void => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [targetDirty, fanDirty, speedDirty])

  /* Leaving the page discards an edited value: name it on the way out. The
   * toast provider sits above the router, so the message survives the unmount. */
  const unsentDrafts = useRef<string[]>([])
  useEffect(() => {
    unsentDrafts.current = [
      fanDirty
        ? fanLinked
          ? `${fanInput.trim()} % fan duty`
          : `${fanAInput.trim()} % fan A, ${fanBInput.trim()} % fan B`
        : null,
      speedDirty ? `${speedInput.trim()} % motor speed` : null,
      targetDirty ? `${targetInput.trim()} °C target` : null,
    ].filter((entry): entry is string => entry !== null)
  }, [fanDirty, speedDirty, targetDirty, fanInput, speedInput, targetInput])
  useEffect(() => {
    return () => {
      const lost = unsentDrafts.current
      if (lost.length === 0) return
      toast.push(
        'info',
        'Unapplied value discarded',
        `${lost.join(', ')} was typed but never sent — nothing was applied. Enter it again and press On if you still want it.`,
      )
    }
    // Mount-only: the ref above always holds the latest drafts.
  }, [])

  /** Say what actually happened to the command — never that the output moved. */
  const announceDispatch = (
    next: MachineControls,
  ): { tone: 'success' | 'info' | 'error'; title: string; detail: string } => {
    const dispatch = next.dispatch
    if (!dispatch || dispatch.state === 'unchanged') {
      return {
        tone: 'info',
        title: 'Saved — no command sent',
        detail:
          "The values were stored, but nothing was published to the machine: this change does not map to a command in the machine's current state.",
      }
    }
    if (dispatch.state === 'offline') {
      return {
        tone: 'info',
        title: 'Saved — machine offline',
        detail: 'The desired state is stored but nothing was published. Re-save while the machine is reachable.',
      }
    }
    if (dispatch.state === 'sent') {
      return {
        tone: 'success',
        title: 'Command sent',
        detail: `${dispatch.commands.map((c) => c.command).join(', ')} published to the broker. The applied values below update only after the device acknowledges and reports telemetry.`,
      }
    }
    const failed = dispatch.commands.filter((c) => c.state === 'rejected' || c.state === 'unavailable')
    return {
      tone: 'error',
      title: 'Saved, but a command failed',
      detail: failed.map((c) => `${c.command}: ${c.error ?? c.state}`).join(' · '),
    }
  }

  const saveControl = async (
    label: string,
    patch: MachineControlsPatch,
    note?: string,
  ): Promise<void> => {
    setPendingControl(label)
    try {
      const announcement = announceDispatch(await saveControls(patch))
      toast.push(announcement.tone, announcement.title, note ? `${announcement.detail} ${note}` : announcement.detail)
    } catch (err) {
      toast.push('error', 'Control not saved', (err as Error).message)
    } finally {
      setPendingControl(null)
    }
  }

  /**
   * Apply sends the VALUE only (shared contract): a temperature apply always
   * dispatches setTargetTemperature and never starts the heater, and a speed
   * apply never resumes the motor. On/Off are separate buttons.
   */
  const applyHeaterTarget = async (): Promise<void> => {
    const parsed = validateTargetTemperature(targetInput)
    if (!parsed.ok) {
      setTargetError(parsed.message)
      return
    }
    setTargetError(null)
    await saveControl('heater', { targetTemperatureC: parsed.value })
  }

  const applyFan = async (): Promise<void> => {
    const parsed = buildFanPatch(fanDraft)
    if (!parsed.ok) {
      setFanError(parsed.message)
      return
    }
    setFanError(null)
    await saveControl('fan', parsed.patch)
  }

  const applyMotorSpeed = async (): Promise<void> => {
    const parsed = validateMotorSpeed(speedInput)
    if (!parsed.ok) {
      setSpeedError(parsed.message)
      return
    }
    setSpeedError(null)
    await saveControl('motor', { motorSpeed: parsed.value })
  }

  /** Heater On means start, so it needs a saved target first. */
  const heaterOn = (): void => {
    if (controls?.targetTemperatureC == null) {
      setTargetError('Save a target temperature first: type it, press Apply, then press On. The heater has no setpoint yet.')
      return
    }
    void saveControl('heater', { heaterOn: true })
  }

  /** Switching the fans apart seeds both fields from the linked duty. */
  const toggleFanLink = (next: boolean): void => {
    setFanLinked(next)
    if (next) return
    const seed = fanInput.trim() !== ''
      ? fanInput.trim()
      : controls?.fanPercent != null
        ? String(controls.fanPercent)
        : ''
    if (fanAInput.trim() === '') setFanAInput(seed)
    if (fanBInput.trim() === '') setFanBInput(seed)
  }

  const pause = () => sendGuarded('pause', 'pause')
  const resume = () => sendGuarded('resume', 'resume')
  const stop = () => {
    setConfirmStop(false)
    void sendGuarded('stop', 'stop')
  }

  /** An Off switch never applies the number typed in its field — say so. */
  const discarded = (what: string, raw: string): string | undefined =>
    raw.trim() === '' ? undefined : `The ${what} you typed (${raw.trim()}) was NOT sent — Off only switches the output off.`

  const fanOn = (): void => void saveControl('fan', { fanOn: true })

  const fanOff = (): void => {
    const note = fanDirty ? discarded('fan duty in per cent', fanInput) : undefined
    setFanInput('')
    setFanError(null)
    void saveControl('fan', { fanOn: false }, note)
  }

  const motorOff = (): void => {
    const note = speedDirty ? discarded('motor speed in per cent', speedInput) : undefined
    setSpeedInput('')
    setSpeedError(null)
    void saveControl('motor', { motorOn: false }, note)
  }

  const heaterOff = (): void => {
    const note = targetDirty ? discarded('target temperature in °C', targetInput) : undefined
    setTargetInput('')
    setTargetError(null)
    void saveControl('heater', { heaterOn: false }, note)
  }

  if (loading && !view) {
    return (
      <>
        <PageHeader eyebrow="Machine control" title="Loading machine…" />
        <Card><div className="card-body"><div className="spinner" /></div></Card>
      </>
    )
  }
  if (error && !view) {
    return (
      <>
        <PageHeader eyebrow="Machine control" title="Machine" />
        <Card><div className="card-body" style={{ padding: 20 }}>Failed to load: {error}</div></Card>
      </>
    )
  }
  if (!machine || !view) {
    return (
      <>
        <PageHeader eyebrow="Machine control" title="No machine linked." />
        <Card><div className="card-body" style={{ padding: 20 }}>Your account has no machine assigned yet.</div></Card>
      </>
    )
  }

  const status = machine.status
  const running = status === 'extruding' || status === 'heating'
  const paused = status === 'paused'
  const offline = status === 'offline'
  const faulted = status === 'error'
  /* Live state first; stored session history is never presented as current. */
  const currentAlerts = alerts.filter((a) => !a.history && (a.severity === 'warning' || a.severity === 'error'))
  const historicalAlerts = alerts.filter((a) => a.history && (a.severity === 'warning' || a.severity === 'error'))

  const controlDisabled = offline || busy !== null
  const controlsBusy = controlsSaving || pendingControl !== null

  /* Applied = telemetry the machine reported; ack = the device's own answer
   * to the command. Neither is derived from the click. */
  const applied = controls?.applied ?? null
  const appliedAt = applied?.sampledAt ? ` · ${timeAgo(applied.sampledAt)}` : ''
  const ackOf = (command: MachineCommandType) => describeDeviceAck(controls?.acks?.[command])
  /** Two separate fans never repeat the same "nothing sent" sentence twice. */
  const fanAckText = ((): string => {
    if (fanLinked) return ackOf('setFan').text
    const fanA = ackOf('setFanA')
    const fanB = ackOf('setFanB')
    return fanA.text === fanB.text
      ? 'No command sent to the device for fan A or fan B yet.'
      : `${fanA.text} ${fanB.text}`
  })()
  const telemetryState = telemetryBadge(telemetry?.recordedAt ?? null)
  const mismatch = setpointMismatch(controls?.targetTemperatureC ?? null, applied?.targetTemperatureC ?? null)
  /* The device's own code, named by the backend's one code-to-text table. */
  const fault = describeFault(telemetry)

  return (
    <>
      <PageHeader
        eyebrow="Machine control"
        title={
          offline
            ? 'Machine is offline.'
            : faulted
              ? 'Machine faulted — heating is off.'
              : running
                ? 'Machine status: running.'
                : paused
                  ? 'Session paused.'
                  : 'Machine is on standby.'
        }
        subtitle="Machine data delivered through the backend API."
        actions={<ConnPill connected={connected} machineName={machine.identifier} transport={realtimeMode} />}
      />

      <div className="stack">
        {/* Connection banner (replaces the old demo banner) */}
        <div className={offline || faulted ? 'alert-banner alert-banner--error' : 'info-banner'} role={offline || faulted ? 'alert' : undefined}>
          <div className="info-banner-left">
            {offline || faulted ? <WarningIcon size={19} /> : <InfoIcon size={19} />}
            <span>
              {offline ? (
                <>
                  <strong>Machine offline.</strong> Last report{' '}
                  {machine.lastSeenAt ? timeAgo(machine.lastSeenAt) : 'never'}. Commands are disabled until it reconnects.
                </>
              ) : faulted ? (
                <>
                  <strong>Machine faulted.</strong> The device reported a latched safety fault, so the heater
                  is off and the machine will not heat. This page cannot clear the latch: the backend has no
                  clear command yet, and the Mega only reopens it once its own safe conditions are met.
                </>
              ) : (
                <>
                  <strong>The backend reports the machine online.</strong> Reported status “{machine.reportedStatus}”.
                </>
              )}
            </span>
          </div>
        </div>

        {(faulted || fault.state === 'reported') && (
          <Card>
            <CardHeader
              icon={<WarningIcon size={18} />}
              title={
                fault.state === 'reported'
                  ? `Fault: ${fault.title} (code ${fault.code})`
                  : 'Fault (latched by the Mega)'
              }
              subtitle="Reported by the device — not inferred by this page"
            />
            <div className="card-body stack" style={{ gap: 8 }}>
              {fault.state === 'reported' ? (
                <>
                  <div>
                    <strong>{fault.title} · code {fault.code}.</strong> {fault.meaning}
                  </div>
                  {!faulted && (
                    <div className="muted" style={{ fontSize: 13 }}>
                      The device reports this fault code while the machine status is not “error”.
                    </div>
                  )}
                  {fault.actions.length > 0 && (
                    <div>
                      <div
                        className="muted"
                        style={{ fontSize: 11.5, letterSpacing: 0.7, textTransform: 'uppercase' }}
                      >
                        What to do
                      </div>
                      <ul style={{ margin: '4px 0 0 18px', padding: 0, fontSize: 13, lineHeight: 1.55 }}>
                        {fault.actions.map((action) => (
                          <li key={action}>{action}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              ) : fault.state === 'none' ? (
                <>
                  <div>
                    <strong>Fault code 0 — no fault reported.</strong>
                  </div>
                  <div className="muted" style={{ fontSize: 13 }}>
                    The machine reports an error status, but its own fault code is 0 (no fault). The two
                    disagree, so this page cannot name a cause: treat the error as unexplained.
                  </div>
                </>
              ) : fault.state === 'unknown' ? (
                <>
                  <div>
                    <strong>Fault code {fault.code}.</strong>
                  </div>
                  <div className="muted" style={{ fontSize: 13 }}>{fault.meaning}</div>
                </>
              ) : (
                <>
                  {/* Either a bare "not reported", or the one cause the backend
                      CAN name without a code: a rejected thermistor reading. */}
                  <div>
                    <strong>{fault.title}.</strong>
                  </div>
                  <div className="muted" style={{ fontSize: 13 }}>{fault.meaning}</div>
                  {fault.actions.length > 0 && (
                    <ul className="muted" style={{ fontSize: 13, margin: '6px 0 0 18px' }}>
                      {fault.actions.map((action) => (
                        <li key={action}>{action}</li>
                      ))}
                    </ul>
                  )}
                </>
              )}
              <div className="muted" style={{ fontSize: 13 }}>
                Clearing: <strong>not available from this app</strong>. There is no clear command in the
                backend, so the latch stays until it is cleared on the device side.
              </div>
              <div className="muted" style={{ fontSize: 13 }}>
                Saving a target temperature is still accepted and stored, but it will not heat while the
                fault is latched.
              </div>
            </div>
          </Card>
        )}

        {/* Live sensor readings (real telemetry) */}
        <Card>
          <CardHeader
            icon={<ActivityIcon size={18} />}
            title="Live Sensor Readings"
            subtitle={telemetry ? `Last sample ${timeAgo(telemetry.recordedAt)}` : 'Awaiting telemetry…'}
            actions={
              telemetry ? (
                <StatusBadge tone={telemetryState.tone} pulse={telemetryState.pulse}>
                  {telemetryState.label}
                </StatusBadge>
              ) : (
                <StatusBadge tone="neutral">Awaiting telemetry</StatusBadge>
              )
            }
          />
          <div className="card-body card-body-flush" style={{ paddingTop: 4 }}>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Parameter</th>
                    <th>Value</th>
                    <th className="hide-sm">Last 48 samples</th>
                    <th className="hide-sm">Target</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {view.sensors.map((s) => {
                    const tone = s.status === 'nominal' ? 'success' : s.status === 'warning' ? 'warning' : 'danger'
                    const decimals = s.decimals ?? 0
                    const value = s.value
                    const noValue = value == null
                    return (
                      <tr key={s.id}>
                        <td style={{ fontWeight: 600 }}>{s.label}</td>
                        <td className="td-num" style={{ fontSize: 15 }}>
                          {value == null || s.valueText != null
                            ? (s.valueText ?? 'Not reported')
                            : `${value.toFixed(decimals)} ${s.unit}`.trim()}
                        </td>
                        <td className="hide-sm">
                          {s.history.length === 0 ? (
                            <span className="muted" style={{ fontSize: 12 }}>no samples</span>
                          ) : (
                            <span className="sensor-spark" aria-hidden>
                              {s.history.slice(-16).map((v, i, arr) => {
                                const lo = Math.min(...arr)
                                const hi = Math.max(...arr, lo + 0.001)
                                const hPct = 20 + ((v - lo) / (hi - lo)) * 80
                                return <span key={i} style={{ height: `${hPct}%` }} />
                              })}
                            </span>
                          )}
                        </td>
                        <td className="td-muted hide-sm">
                          {s.target == null ? '—' : `${s.target.toFixed(decimals)} ${s.unit}`}
                        </td>
                        <td>
                          <StatusBadge tone={noValue ? 'neutral' : (s.statusTone ?? tone)} pulse={!noValue && connected && !s.statusLabel}>
                            {noValue
                              ? '—'
                              : (s.statusLabel ?? (s.status === 'nominal' ? 'Nominal' : s.status === 'warning' ? 'Drifting' : 'Check'))}
                          </StatusBadge>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </Card>

        {/* Subsystems */}
        <Card>
          <CardHeader icon={<CpuIcon size={18} />} title="Subsystem Status" subtitle="Derived from the latest reported telemetry" />
          <div className="card-body" style={{ paddingTop: 4 }}>
            <div className="grid grid-4">
              {view.subsystems.map((sub) => {
                const Icon = SUB_ICON[sub.key]
                const tone =
                  sub.state === 'on' ? 'success' : sub.state === 'fault' ? 'danger' : 'neutral'
                return (
                  <div key={sub.key} className={`subsystem-tile ${sub.state === 'off' ? 'off' : ''} ${sub.state === 'fault' ? 'fault' : ''}`}>
                    <span className="subsystem-tile-icon">
                      <Icon size={19} />
                    </span>
                    <div>
                      <div className="subsystem-tile-title">{sub.label}</div>
                      <StatusBadge tone={tone} pulse={sub.state === 'on' && !sub.stateLabel}>
                        {sub.stateLabel ?? (sub.state === 'on' ? 'Active' : sub.state === 'fault' ? 'Fault' : sub.state === 'off' ? 'Off' : 'Not reported')}
                      </StatusBadge>
                      <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{sub.detail}</div>
                    </div>
                  </div>
                )
              })}
            </div>
            <div className="muted" style={{ fontSize: 13, marginTop: 12 }}>
              Machine “{machine.name}” · reported status {machine.reportedStatus} · last seen{' '}
              {machine.lastSeenAt ? timeAgo(machine.lastSeenAt) : 'never'}
            </div>
          </div>
        </Card>

        {/* Session control — guarded commands to the backend */}
        <Card>
          <CardHeader
            icon={<PlayIcon size={16} />}
            title="Session Control"
            subtitle="Commands are validated by the backend before reaching the machine."
          />
          <div className="card-body">
            <div className="session-control-row">
              <div className="field" style={{ maxWidth: 320 }}>
                <label className="field-label">Current session</label>
                <div className="muted" style={{ fontSize: 13.5, lineHeight: 1.5 }}>
                  {activeSession
                    ? `Started ${timeAgo(activeSession.startedAt)}${activeSession.materialInput != null ? ` · ${Math.round(activeSession.materialInput)} g PET loaded` : ''}${activeSession.status === 'paused' ? ' · paused' : ''}`
                    : 'No active session on this machine.'}
                </div>
              </div>

              <div className="session-control-actions">
                {paused ? (
                  <Button onClick={resume} disabled={controlDisabled}>
                    <PlayIcon size={15} /> {busy === 'resume' ? 'Sending…' : 'Resume'}
                  </Button>
                ) : (
                  <Button variant="secondary" onClick={pause} disabled={controlDisabled || !running}>
                    <PauseIcon size={15} /> {busy === 'pause' ? 'Sending…' : 'Pause'}
                  </Button>
                )}
                <Button variant="danger" onClick={() => setConfirmStop(true)} disabled={controlDisabled || (!running && !paused)}>
                  <span className="btn-dot" /> Stop
                </Button>
              </div>
            </div>
            <div className="row" style={{ gap: 8, marginTop: 12 }}>
              <LinkIcon size={14} style={{ color: 'var(--text-3)' }} />
              <span className="muted" style={{ fontSize: 12.5 }}>
                Session start from the web dashboard arrives in the firmware phase. Commands are validated,
                audited and published through the backend; physical execution must be confirmed from telemetry.
              </span>
            </div>
          </div>
        </Card>

        {/* Hardware controls — saved desired state (fans / motor / heater target) */}
        <Card>
          <CardHeader
            icon={<CpuIcon size={18} />}
            title="Hardware Controls"
            subtitle="Saving a control dispatches the matching command. Applied values come from telemetry and the device ack."
            actions={<span className="meta-tag">Desired → dispatched</span>}
          />
          <div className="card-body stack" style={{ gap: 14, paddingTop: 4 }}>
            {controlsError && (
              <div className="alert-banner alert-banner--error" role="alert">
                <WarningIcon size={18} />
                <span>{controlsError}</span>
              </div>
            )}

            <div className="grid grid-3">
              {/* Cooling fans */}
              <div className="subsystem-tile" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
                <div className="row" style={{ gap: 10, alignItems: 'center' }}>
                  <span className="subsystem-tile-icon"><FanIcon size={19} /></span>
                  <div>
                    <div className="subsystem-tile-title">Cooling fans</div>
                    <div className="muted" style={{ fontSize: 12.5 }}>
                      {controls
                        ? `${controls.fanOn ? 'Saved: on' : 'Saved: off'} · ${
                            controls.fanLinked ?? true
                              ? controls.fanPercent != null ? `${controls.fanPercent} % on both fans` : 'no duty saved'
                              : `A ${controls.fanAPercent ?? '—'} % · B ${controls.fanBPercent ?? '—'} %`
                          }`
                        : 'Not loaded'}
                    </div>
                  </div>
                </div>

                <label
                  className="row"
                  htmlFor="fan-linked"
                  style={{ gap: 8, alignItems: 'center', fontSize: 13, cursor: controlsBusy ? 'default' : 'pointer' }}
                >
                  <input
                    id="fan-linked"
                    type="checkbox"
                    checked={fanLinked}
                    disabled={controlsBusy}
                    onChange={(e) => toggleFanLink(e.target.checked)}
                  />
                  <span>Speed applies to both fans</span>
                </label>

                {fanLinked ? (
                  <div className="field">
                    <label className="field-label" htmlFor="fan-percent">Cooling (%)</label>
                    <input
                      id="fan-percent"
                      className="input"
                      type="number"
                      inputMode="numeric"
                      min={FAN_MIN_PERCENT}
                      max={FAN_MAX_PERCENT}
                      step={1}
                      placeholder={`${FAN_MIN_PERCENT}–${FAN_MAX_PERCENT}`}
                      value={fanInput}
                      onChange={(e) => setFanInput(e.target.value)}
                    />
                  </div>
                ) : (
                  <div className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
                    <div className="field" style={{ flex: 1, minWidth: 0 }}>
                      <label className="field-label" htmlFor="fan-a-percent">Fan A (%)</label>
                      <input
                        id="fan-a-percent"
                        className="input"
                        type="number"
                        inputMode="numeric"
                        min={FAN_MIN_PERCENT}
                        max={FAN_MAX_PERCENT}
                        step={1}
                        placeholder={`${FAN_MIN_PERCENT}–${FAN_MAX_PERCENT}`}
                        value={fanAInput}
                        onChange={(e) => setFanAInput(e.target.value)}
                      />
                    </div>
                    <div className="field" style={{ flex: 1, minWidth: 0 }}>
                      <label className="field-label" htmlFor="fan-b-percent">Fan B (%)</label>
                      <input
                        id="fan-b-percent"
                        className="input"
                        type="number"
                        inputMode="numeric"
                        min={FAN_MIN_PERCENT}
                        max={FAN_MAX_PERCENT}
                        step={1}
                        placeholder={`${FAN_MIN_PERCENT}–${FAN_MAX_PERCENT}`}
                        value={fanBInput}
                        onChange={(e) => setFanBInput(e.target.value)}
                      />
                    </div>
                  </div>
                )}

                {fanDirty && (
                  <div className="muted" role="status" style={{ fontSize: 12, color: 'var(--warning)' }}>
                    Edited — not applied. Press Apply to send{' '}
                    {fanLinked
                      ? `${fanInput.trim() || '—'} % to both fans`
                      : `A ${fanAInput.trim() || '—'} % and B ${fanBInput.trim() || '—'} %`}
                    .
                  </div>
                )}
                {fanError && (
                  <div className="alert-banner alert-banner--error" role="alert">
                    <span>{fanError}</span>
                  </div>
                )}
                <div className="row" style={{ gap: 8 }}>
                  <Button size="sm" onClick={() => void applyFan()} disabled={controlsBusy}>
                    {pendingControl === 'fan' ? 'Applying…' : 'Apply'}
                  </Button>
                  <Button
                    size="sm"
                    variant={controls?.fanOn ? 'primary' : 'secondary'}
                    onClick={fanOn}
                    disabled={controlsBusy}
                  >
                    On
                  </Button>
                  <Button
                    size="sm"
                    variant={controls && !controls.fanOn ? 'primary' : 'secondary'}
                    onClick={fanOff}
                    disabled={controlsBusy}
                  >
                    Off
                  </Button>
                </div>
                <div
                  className={
                    ackOf('setFanA').rejected || ackOf('setFanB').rejected || ackOf('setFan').rejected
                      ? 'alert-banner alert-banner--error'
                      : 'muted'
                  }
                  style={{ fontSize: 12, lineHeight: 1.5 }}
                >
                  {fanLinked ? (
                    <>
                      {applied?.fanPercent != null
                        ? `Applied duty reported by the machine: ${applied.fanPercent} %${appliedAt}`
                        : 'Applied fan duty not reported'}
                    </>
                  ) : (
                    <>
                      {`Applied fan A: ${applied?.fanAPercent != null ? `${applied.fanAPercent} %` : 'not reported'} · `}
                      {`Applied fan B: ${applied?.fanBPercent != null ? `${applied.fanBPercent} %` : 'not reported'}${appliedAt}`}
                    </>
                  )}
                  <br />
                  Commanded duty — the fans have no tachometer, so this is the duty the Mega commands, not
                  proof that they spin.
                  <br />
                  {fanAckText}
                </div>
              </div>

              {/* Stepper motor */}
              <div className="subsystem-tile" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
                <div className="row" style={{ gap: 10, alignItems: 'center' }}>
                  <span className="subsystem-tile-icon"><MotorIcon size={19} /></span>
                  <div>
                    <div className="subsystem-tile-title">Stepper motor</div>
                    <div className="muted" style={{ fontSize: 12.5 }}>
                      {controls
                        ? `${controls.motorOn ? 'Saved: on (commanded)' : 'Saved: off'}${controls.motorSpeed != null ? ` · ${controls.motorSpeed} %` : ''}`
                        : 'Not loaded'}
                    </div>
                  </div>
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="motor-speed">Speed (%)</label>
                  <input
                    id="motor-speed"
                    className="input"
                    type="number"
                    inputMode="numeric"
                    min={MOTOR_SPEED_MIN_PERCENT}
                    max={MOTOR_SPEED_MAX_PERCENT}
                    step={1}
                    placeholder={`${MOTOR_SPEED_MIN_PERCENT}–${MOTOR_SPEED_MAX_PERCENT}`}
                    value={speedInput}
                    onChange={(e) => setSpeedInput(e.target.value)}
                  />
                </div>
                {speedDirty && (
                  <div className="muted" role="status" style={{ fontSize: 12, color: 'var(--warning)' }}>
                    Edited — not applied. Press Apply to send {speedInput.trim()} %.
                  </div>
                )}
                {speedError && (
                  <div className="alert-banner alert-banner--error" role="alert">
                    <span>{speedError}</span>
                  </div>
                )}
                <div className="row" style={{ gap: 8 }}>
                  <Button size="sm" onClick={() => void applyMotorSpeed()} disabled={controlsBusy}>
                    {pendingControl === 'motor' ? 'Applying…' : 'Apply'}
                  </Button>
                  <Button
                    size="sm"
                    variant={controls?.motorOn ? 'primary' : 'secondary'}
                    onClick={() => void saveControl('motor', { motorOn: true })}
                    disabled={controlsBusy}
                  >
                    On
                  </Button>
                  <Button
                    size="sm"
                    variant={controls && !controls.motorOn ? 'primary' : 'secondary'}
                    onClick={motorOff}
                    disabled={controlsBusy}
                  >
                    Off
                  </Button>
                </div>
                <div className={ackOf('setMotorSpeed').rejected ? 'alert-banner alert-banner--error' : 'muted'} style={{ fontSize: 12, lineHeight: 1.5 }}>
                  {applied?.motorPercent != null
                    ? `Commanded rate at the Mega: ${applied.motorPercent} %${appliedAt}`
                    : 'Commanded rate not reported'}
                  <br />
                  {ackOf('setMotorSpeed').text}
                  <br />
                  Open-loop A4988 with no encoder: this is the step rate the Mega is commanding, not a
                  measured speed. A disconnected, stalled or slipping motor reads the same here, so it
                  cannot be detected — check the extruder by eye.
                  <br />
                  Off is sent as pause: the motor stops, the heater keeps regulating.
                </div>
              </div>

              {/* Temperature target */}
              <div className="subsystem-tile" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
                <div className="row" style={{ gap: 10, alignItems: 'center' }}>
                  <span className="subsystem-tile-icon"><ThermometerIcon size={19} /></span>
                  <div>
                    <div className="subsystem-tile-title">Temperature target</div>
                    <div className="muted" style={{ fontSize: 12.5 }}>
                      {controls?.targetTemperatureC != null ? `Saved: ${controls.targetTemperatureC} °C` : 'No target saved'}
                      {controls ? (controls.heaterOn ? ' · heater on' : ' · heater off') : ''}
                    </div>
                  </div>
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="target-temperature">Target (°C)</label>
                  <input
                    id="target-temperature"
                    className="input"
                    type="number"
                    inputMode="numeric"
                    min={TARGET_TEMPERATURE_MIN_C}
                    max={TARGET_TEMPERATURE_MAX_C}
                    step={1}
                    placeholder={`${TARGET_TEMPERATURE_MIN_C}–${TARGET_TEMPERATURE_MAX_C}`}
                    value={targetInput}
                    onChange={(e) => setTargetInput(e.target.value)}
                  />
                </div>
                {targetDirty && (
                  <div className="muted" role="status" style={{ fontSize: 12, color: 'var(--warning)' }}>
                    Edited — not applied. Press Apply to save {targetInput.trim() || '—'} °C.
                  </div>
                )}
                {targetError && (
                  <div className="alert-banner alert-banner--error" role="alert">
                    <span>{targetError}</span>
                  </div>
                )}
                <div className="row" style={{ gap: 8 }}>
                  <Button size="sm" onClick={() => void applyHeaterTarget()} disabled={controlsBusy}>
                    {pendingControl === 'heater' ? 'Applying…' : 'Apply'}
                  </Button>
                  <Button
                    size="sm"
                    variant={controls?.heaterOn ? 'primary' : 'secondary'}
                    onClick={heaterOn}
                    disabled={controlsBusy || controls?.targetTemperatureC == null}
                    aria-describedby={controls?.targetTemperatureC == null ? 'heater-on-reason' : undefined}
                  >
                    On
                  </Button>
                  <Button
                    size="sm"
                    variant={controls && !controls.heaterOn ? 'primary' : 'secondary'}
                    onClick={heaterOff}
                    disabled={controlsBusy}
                  >
                    Off
                  </Button>
                </div>
                {controls?.targetTemperatureC == null && (
                  <div className="muted" id="heater-on-reason" style={{ fontSize: 12 }}>
                    On is disabled until a target temperature is saved. Press Apply to save the target,
                    then On starts the heater.
                  </div>
                )}
                {mismatch && (
                  <div className="alert-banner alert-banner--warning" role="alert">
                    <WarningIcon size={18} />
                    <span>
                      Saved <strong>{mismatch.savedC} °C</strong>, but the machine reports{' '}
                      <strong>{mismatch.reportedC} °C</strong>. A Mega restart resets its target to the
                      default 245 °C — press Apply to re-send the saved target.
                    </span>
                  </div>
                )}
                <div className={ackOf('setTargetTemperature').rejected ? 'alert-banner alert-banner--error' : 'muted'} style={{ fontSize: 12, lineHeight: 1.5 }}>
                  {applied?.temperatureC != null
                    ? `Reads ${applied.temperatureC} °C · machine target ${
                        applied.targetTemperatureC != null ? `${applied.targetTemperatureC} °C` : 'not reported'
                      }${appliedAt}`
                    : 'Temperature not reported'}
                  <br />
                  {ackOf('setTargetTemperature').text}
                  <br />
                  Off is sent as stop: heating and motor stop, the machine cools.
                </div>
              </div>
            </div>

            <div className="muted" style={{ fontSize: 12.5, lineHeight: 1.55 }}>
              Each On/Off and value is saved and dispatched as a guarded command (guard → audit → broker).
              The "Applied" lines are the last values the machine reported in telemetry and the device's
              own command ack — a sent command is not proof that an output moved, and the fans keep a
              100 % floor while the machine is hot or not idle, so the reported duty can differ from the
              saved one. The stepper is open-loop: its number is the commanded step rate and nothing in
              this system can confirm the motor is connected or turning.
            </div>
          </div>
        </Card>

        {/* Warnings */}
        <Card>
          <CardHeader
            icon={<WarningIcon size={18} />}
            title="Warnings & Errors"
            actions={<span className="meta-tag">Now = live state · History = stored sessions</span>}
          />
          <div className="card-body stack" style={{ paddingTop: 4, gap: 14 }}>
            {currentAlerts.length === 0 && historicalAlerts.length === 0 ? (
              <div className="ok-banner">
                <CheckCircleIcon size={20} />
                <div>
                  <strong>No warnings are currently reported.</strong>
                  <div className="muted" style={{ fontSize: 13 }}>
                    No warning or error alerts are currently available; unreported telemetry is not confirmation that the machine is healthy.
                  </div>
                </div>
              </div>
            ) : (
              <>
                {currentAlerts.length > 0 && (
                  <div className="stack" style={{ gap: 10 }}>
                    <div className="muted" style={{ fontSize: 11.5, letterSpacing: 0.7, textTransform: 'uppercase' }}>Now</div>
                    {currentAlerts.map((a) => (
                      <div key={a.id} className={`alert-banner alert-banner--${a.severity === 'error' ? 'error' : 'warning'}`}>
                        <WarningIcon size={18} />
                        <div>
                          <strong>{a.title}</strong>
                          <div className="muted" style={{ fontSize: 13 }}>{a.message}</div>
                          <div className="muted" style={{ fontSize: 12 }}>{timeAgo(a.date)}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {historicalAlerts.length > 0 && (
                  <div className="stack" style={{ gap: 10 }}>
                    <div className="muted" style={{ fontSize: 11.5, letterSpacing: 0.7, textTransform: 'uppercase' }}>
                      History — stored session records, not current state
                    </div>
                    {historicalAlerts.map((a) => (
                      <div key={a.id} className={`alert-banner alert-banner--${a.severity === 'error' ? 'error' : 'warning'}`}>
                        <WarningIcon size={18} />
                        <div>
                          <strong>{a.title}</strong>
                          <div className="muted" style={{ fontSize: 13 }}>{a.message}</div>
                          <div className="muted" style={{ fontSize: 12 }}>{timeAgo(a.date)}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </Card>
      </div>

      {/* Stop confirmation */}
      {confirmStop && (
        <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && setConfirmStop(false)}>
          <div className="modal modal-sm" role="dialog" aria-modal="true">
            <div className="modal-header">
              <div className="modal-title">Stop this session?</div>
            </div>
            <div className="modal-body">
              A stop command will be validated by the backend and queued for delivery. This dialog
              cannot confirm the heater or spooler state; check fresh telemetry after the machine acknowledges it.
            </div>
            <div className="modal-footer">
              <button className="btn btn-ghost" onClick={() => setConfirmStop(false)}>Cancel</button>
              <button className="btn btn-primary" onClick={stop} disabled={busy === 'stop'}>
                <StopIcon size={14} /> {busy === 'stop' ? 'Sending…' : 'Stop session'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
