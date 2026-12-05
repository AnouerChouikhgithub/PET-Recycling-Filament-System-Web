import { useEffect, useState } from 'react'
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
  FAN_MAX_PERCENT,
  FAN_MIN_PERCENT,
  MOTOR_SPEED_MAX_PERCENT,
  MOTOR_SPEED_MIN_PERCENT,
  TARGET_TEMPERATURE_MAX_C,
  TARGET_TEMPERATURE_MIN_C,
  validateFanPercent,
  validateMotorSpeed,
  validateTargetTemperature,
} from '../lib/machineControls'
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
  } = useMachine()
  const toast = useToast()

  const [confirmStop, setConfirmStop] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [targetInput, setTargetInput] = useState('')
  const [targetError, setTargetError] = useState<string | null>(null)
  const [fanInput, setFanInput] = useState('')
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

  useEffect(() => {
    if (controls?.fanPercent != null) setFanInput(String(controls.fanPercent))
  }, [controls?.fanPercent])

  useEffect(() => {
    if (controls?.motorSpeed != null) setSpeedInput(String(controls.motorSpeed))
  }, [controls?.motorSpeed])

  /** Say what actually happened to the command — never that the output moved. */
  const announceDispatch = (next: MachineControls): void => {
    const dispatch = next.dispatch
    if (!dispatch || dispatch.state === 'unchanged') {
      toast.push('info', 'Control saved', 'No dispatchable change was in that request.')
      return
    }
    if (dispatch.state === 'offline') {
      toast.push('info', 'Saved — machine offline', 'The desired state is stored but nothing was published. Re-save while the machine is reachable.')
      return
    }
    if (dispatch.state === 'sent') {
      toast.push(
        'success',
        'Command sent',
        `${dispatch.commands.map((c) => c.command).join(', ')} published to the broker. The applied values below update only after the device acknowledges and reports telemetry.`,
      )
      return
    }
    const failed = dispatch.commands.filter((c) => c.state === 'rejected' || c.state === 'unavailable')
    toast.push('error', 'Saved, but a command failed', failed.map((c) => `${c.command}: ${c.error ?? c.state}`).join(' · '))
  }

  const saveControl = async (label: string, patch: MachineControlsPatch): Promise<void> => {
    setPendingControl(label)
    try {
      announceDispatch(await saveControls(patch))
    } catch (err) {
      toast.push('error', 'Control not saved', (err as Error).message)
    } finally {
      setPendingControl(null)
    }
  }

  const applyHeaterTarget = async (): Promise<void> => {
    const parsed = validateTargetTemperature(targetInput)
    if (!parsed.ok) {
      setTargetError(parsed.message)
      return
    }
    setTargetError(null)
    await saveControl('heater', { heaterOn: true, targetTemperatureC: parsed.value })
  }

  const applyFan = async (): Promise<void> => {
    const parsed = validateFanPercent(fanInput)
    if (!parsed.ok) {
      setFanError(parsed.message)
      return
    }
    setFanError(null)
    await saveControl('fan', { fanOn: true, fanPercent: parsed.value })
  }

  const applyMotorSpeed = async (): Promise<void> => {
    const parsed = validateMotorSpeed(speedInput)
    if (!parsed.ok) {
      setSpeedError(parsed.message)
      return
    }
    setSpeedError(null)
    await saveControl('motor', { motorOn: true, motorSpeed: parsed.value })
  }

  const pause = () => sendGuarded('pause', 'pause')
  const resume = () => sendGuarded('resume', 'resume')
  const stop = () => {
    setConfirmStop(false)
    void sendGuarded('stop', 'stop')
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
  const activeWarnings = alerts.filter((a) => a.severity === 'warning' || a.severity === 'error')

  const controlDisabled = offline || busy !== null
  const controlsBusy = controlsSaving || pendingControl !== null

  /* Applied = telemetry the machine reported; ack = the device's own answer
   * to the command. Neither is derived from the click. */
  const applied = controls?.applied ?? null
  const appliedAt = applied?.sampledAt ? ` · ${timeAgo(applied.sampledAt)}` : ''
  const ackOf = (command: MachineCommandType): { text: string; rejected: boolean } => {
    const ack = controls?.acks?.[command]
    if (!ack) return { text: 'No command sent to the device yet.', rejected: false }
    const value = ack.value != null ? ` ${Math.round(ack.value)}` : ''
    if (ack.state === 'accepted') return { text: `Device ack: ${ack.command}${value} accepted.`, rejected: false }
    if (ack.state === 'rejected') return { text: `Device ack: ${ack.command}${value} rejected.`, rejected: true }
    return { text: `Sent ${ack.command}${value}, waiting for the device ack.`, rejected: false }
  }

  return (
    <>
      <PageHeader
        eyebrow="Machine control"
        title={offline ? 'Machine is offline.' : running ? 'Machine status: running.' : paused ? 'Session paused.' : 'Machine is on standby.'}
        subtitle="Machine data delivered through the backend API."
        actions={<ConnPill connected={connected} machineName={machine.identifier} transport={realtimeMode} />}
      />

      <div className="stack">
        {/* Connection banner (replaces the old demo banner) */}
        <div className={`info-banner ${offline ? '' : ''}`}>
          <div className="info-banner-left">
            {offline ? <WarningIcon size={19} /> : <InfoIcon size={19} />}
            <span>
              {offline ? (
                <>
                  <strong>Machine offline.</strong> Last report{' '}
                  {machine.lastSeenAt ? timeAgo(machine.lastSeenAt) : 'never'}. Commands are disabled until it reconnects.
                </>
              ) : (
                <>
                  <strong>The backend reports the machine online.</strong> Reported status “{machine.reportedStatus}”.
                </>
              )}
            </span>
          </div>
        </div>

        {/* Live sensor readings (real telemetry) */}
        <Card>
          <CardHeader
            icon={<ActivityIcon size={18} />}
            title="Live Sensor Readings"
            subtitle={telemetry ? `Last sample ${timeAgo(telemetry.recordedAt)}` : 'Awaiting telemetry…'}
            actions={
              telemetry ? (
                <StatusBadge tone="success" pulse>Reporting</StatusBadge>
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
                          {value == null ? 'Not reported' : (s.valueText ?? `${value.toFixed(decimals)} ${s.unit}`.trim())}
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
                          <StatusBadge tone={noValue ? 'neutral' : tone} pulse={!noValue && connected}>
                            {noValue ? '—' : s.status === 'nominal' ? 'Nominal' : s.status === 'warning' ? 'Drifting' : 'Check'}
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
                      <StatusBadge tone={tone} pulse={sub.state === 'on'}>
                        {sub.state === 'on' ? 'Active' : sub.state === 'fault' ? 'Fault' : sub.state === 'off' ? 'Off' : 'Not reported'}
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
                        ? `${controls.fanOn ? 'Saved: on' : 'Saved: off'}${controls.fanPercent != null ? ` · ${controls.fanPercent} %` : ''}`
                        : 'Not loaded'}
                    </div>
                  </div>
                </div>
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
                {fanError && (
                  <div className="alert-banner alert-banner--error" role="alert">
                    <span>{fanError}</span>
                  </div>
                )}
                <div className="row" style={{ gap: 8 }}>
                  <Button
                    size="sm"
                    variant={controls?.fanOn ? 'primary' : 'secondary'}
                    onClick={() => void applyFan()}
                    disabled={controlsBusy}
                  >
                    {pendingControl === 'fan' ? 'Saving…' : 'On'}
                  </Button>
                  <Button
                    size="sm"
                    variant={controls && !controls.fanOn ? 'primary' : 'secondary'}
                    onClick={() => void saveControl('fan', { fanOn: false })}
                    disabled={controlsBusy}
                  >
                    Off
                  </Button>
                </div>
                <div className={ackOf('setFan').rejected ? 'alert-banner alert-banner--error' : 'muted'} style={{ fontSize: 12, lineHeight: 1.5 }}>
                  {applied?.fanPercent != null
                    ? `Applied at the Mega: ${applied.fanPercent} %${appliedAt}`
                    : 'Applied fan duty not reported'}
                  <br />
                  {ackOf('setFan').text}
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
                        ? `${controls.motorOn ? 'Saved: on' : 'Saved: off'}${controls.motorSpeed != null ? ` · ${controls.motorSpeed} %` : ''}`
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
                {speedError && (
                  <div className="alert-banner alert-banner--error" role="alert">
                    <span>{speedError}</span>
                  </div>
                )}
                <div className="row" style={{ gap: 8 }}>
                  <Button
                    size="sm"
                    variant={controls?.motorOn ? 'primary' : 'secondary'}
                    onClick={() => void applyMotorSpeed()}
                    disabled={controlsBusy}
                  >
                    {pendingControl === 'motor' ? 'Saving…' : 'On'}
                  </Button>
                  <Button
                    size="sm"
                    variant={controls && !controls.motorOn ? 'primary' : 'secondary'}
                    onClick={() => void saveControl('motor', { motorOn: false })}
                    disabled={controlsBusy}
                  >
                    Off
                  </Button>
                </div>
                <div className={ackOf('setMotorSpeed').rejected ? 'alert-banner alert-banner--error' : 'muted'} style={{ fontSize: 12, lineHeight: 1.5 }}>
                  {applied?.motorPercent != null
                    ? `Applied at the Mega: ${applied.motorPercent} %${appliedAt}`
                    : 'Applied motor speed not reported'}
                  <br />
                  {ackOf('setMotorSpeed').text}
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
                {targetError && (
                  <div className="alert-banner alert-banner--error" role="alert">
                    <span>{targetError}</span>
                  </div>
                )}
                <div className="row" style={{ gap: 8 }}>
                  <Button
                    size="sm"
                    variant={controls?.heaterOn ? 'primary' : 'secondary'}
                    onClick={() => void applyHeaterTarget()}
                    disabled={controlsBusy}
                  >
                    {pendingControl === 'heater' ? 'Saving…' : 'On'}
                  </Button>
                  <Button
                    size="sm"
                    variant={controls && !controls.heaterOn ? 'primary' : 'secondary'}
                    onClick={() => void saveControl('heater', { heaterOn: false })}
                    disabled={controlsBusy}
                  >
                    Off
                  </Button>
                </div>
                <div className={ackOf('setTargetTemperature').rejected ? 'alert-banner alert-banner--error' : 'muted'} style={{ fontSize: 12, lineHeight: 1.5 }}>
                  {applied?.temperatureC != null
                    ? `Reads ${applied.temperatureC} °C · reported target ${applied.targetTemperatureC ?? '—'} °C${appliedAt}`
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
              saved one.
            </div>
          </div>
        </Card>

        {/* Warnings */}
        <Card>
          <CardHeader
            icon={<WarningIcon size={18} />}
            title="Warnings & Errors"
            actions={<span className="meta-tag">Derived from machine state</span>}
          />
          <div className="card-body" style={{ paddingTop: 4 }}>
            {activeWarnings.length === 0 ? (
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
              <div className="stack" style={{ gap: 10 }}>
                {activeWarnings.map((a) => (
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
