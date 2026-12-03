import { useState } from 'react'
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
import {
  COMMAND_ACK_NOT_OBSERVABLE,
  FAN_SPEED_NOT_REPORTED,
  SENDING_FEEDBACK,
  feedbackFromFailure,
  feedbackFromResult,
  mentionsFan,
} from '../lib/commandFeedback'
import type { CommandFeedback } from '../lib/commandFeedback'
import {
  MOTOR_SPEED_FULL_SCALE_STEPS_PER_SECOND,
  MOTOR_SPEED_MAX_PERCENT,
  MOTOR_SPEED_MIN_PERCENT,
  formatMotorSpeedPercent,
  validateMotorSpeedPercent,
} from '../lib/motorSpeed'
import type { MachineCommandType } from '../types/api'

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
  } = useMachine()
  const toast = useToast()

  const [confirmStop, setConfirmStop] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [speedInput, setSpeedInput] = useState('')
  const [speedError, setSpeedError] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<CommandFeedback | null>(null)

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
    setFeedback(SENDING_FEEDBACK)
    try {
      const result = await sendCommand(command, value)
      const next = feedbackFromResult(result)
      setFeedback(next)
      // Only a real acknowledgement gets a success toast; publication is informational.
      toast.push(next.tone === 'danger' ? 'error' : next.tone === 'success' ? 'success' : 'info', next.title, next.detail)
    } catch (err) {
      const next = feedbackFromFailure(err)
      setFeedback(next)
      toast.push('error', next.title, next.detail)
    } finally {
      setBusy(null)
    }
  }

  const pause = () => sendGuarded('pause', 'pause')
  const resume = () => sendGuarded('resume', 'resume')
  const stop = () => {
    setConfirmStop(false)
    void sendGuarded('stop', 'stop')
  }

  const sendMotorSpeed = () => {
    const parsed = validateMotorSpeedPercent(speedInput)
    if (!parsed.ok) {
      setSpeedError(parsed.message)
      // A 0 % speed is a firmware rejection — reported, never silently ignored.
      setFeedback({ phase: 'rejected', title: 'Rejected', detail: parsed.message, tone: 'danger', reason: parsed.message })
      return
    }
    setSpeedError(null)
    void sendGuarded('motor', 'setMotorSpeed', parsed.value)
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

        {/* Motor speed command — percent of full scale (1-100) */}
        <Card>
          <CardHeader
            icon={<MotorIcon size={18} />}
            title="Motor speed"
            subtitle={`Percent of full scale — ${MOTOR_SPEED_FULL_SCALE_STEPS_PER_SECOND} steps/s at 100 %.`}
            actions={<span className="meta-tag">Guarded command</span>}
          />
          <div className="card-body stack" style={{ gap: 14 }}>
            <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <div className="field" style={{ flex: '1 1 200px', maxWidth: 240 }}>
                <label className="field-label" htmlFor="motor-speed">Motor speed (%)</label>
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
                  disabled={controlDisabled}
                />
              </div>
              <Button onClick={sendMotorSpeed} disabled={controlDisabled}>
                {busy === 'motor' ? 'Sending…' : 'Send speed'}
              </Button>
              <span className="muted" style={{ fontSize: 12.5 }}>
                Last reported: {formatMotorSpeedPercent(telemetry?.motorSpeed)}
              </span>
            </div>

            {speedError && (
              <div className="alert-banner alert-banner--error" role="alert">
                <span>{speedError}</span>
              </div>
            )}

            <div className="muted" style={{ fontSize: 12.5, lineHeight: 1.55 }}>
              1–100 %. A speed of 0 % is rejected by the firmware — use Pause or Stop to halt the
              motor. The backend validates and audits the command before anything reaches the
              machine.
            </div>

            <div className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
              <FanIcon size={16} style={{ color: 'var(--text-3)' }} />
              <div>
                <span className="meta-tag">Speed not reported</span>{' '}
                <span style={{ fontSize: 13 }}>{FAN_SPEED_NOT_REPORTED}</span>
              </div>
            </div>

            {feedback && <CommandFeedbackBanner feedback={feedback} />}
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

const PHASE_LABEL: Record<CommandFeedback['phase'], string> = {
  sending: 'Sending',
  published: 'Published',
  queued_not_sent: 'Queued, not sent',
  acknowledged: 'Acknowledged',
  rejected: 'Rejected',
  no_answer: 'No answer',
}

/** The command result as the backend actually reported it — nothing more. */
function CommandFeedbackBanner({ feedback }: { feedback: CommandFeedback }) {
  const className =
    feedback.tone === 'danger'
      ? 'alert-banner alert-banner--error'
      : feedback.tone === 'warning'
        ? 'alert-banner alert-banner--warning'
        : feedback.tone === 'success'
          ? 'ok-banner'
          : 'info-banner'

  return (
    <div className={className} role="status" aria-live="polite">
      <div>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <strong>{feedback.title}</strong>
          <span className="meta-tag">{PHASE_LABEL[feedback.phase]}</span>
        </div>
        <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>{feedback.detail}</div>
        {feedback.commandId && (
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>Command id {feedback.commandId}</div>
        )}
        {feedback.phase === 'published' && (
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{COMMAND_ACK_NOT_OBSERVABLE}</div>
        )}
        {feedback.phase === 'rejected' && mentionsFan(feedback.reason) && (
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{FAN_SPEED_NOT_REPORTED}</div>
        )}
      </div>
    </div>
  )
}
