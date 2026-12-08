/**
 * 3awedlou API CONTRACT (web copy)
 * --------------------------------
 * These types mirror the Symfony backend responses EXACTLY (see
 * the backend README (API contract)). The mobile app holds an equivalent copy —
 * the two must never drift: same field names, same status enums, same
 * envelope. When the backend contract changes, update both.
 */

/** Every API response is wrapped in this envelope. */
export interface ApiEnvelope<T> {
  success: boolean
  data: T
  meta?: Record<string, unknown>
}

export interface ApiErrorBody {
  code: string
  message: string
  details?: Record<string, string[]>
}

/**
 * Machine lifecycle. `offline` is DERIVED by the backend from `lastSeenAt`
 * (a machine whose last report is older than MACHINE_OFFLINE_AFTER_MINUTES);
 * devices never report it themselves.
 */
export type MachineStatus = 'idle' | 'heating' | 'extruding' | 'paused' | 'error' | 'offline'

export type SessionStatus = 'in_progress' | 'paused' | 'completed' | 'failed'

export type FilamentQuality = 'excellent' | 'good' | 'fair' | 'poor'

/** Commands accepted by POST /api/machines/{id}/commands (safe, guarded). */
export type MachineCommandType =
  | 'start'
  | 'pause'
  | 'resume'
  | 'stop'
  | 'setTargetTemperature'
  | 'setMotorSpeed'
  /** Both fans at one duty (fanLinked true). */
  | 'setFan'
  /** Fan A alone (fanLinked false). */
  | 'setFanA'
  /** Fan B alone (fanLinked false). */
  | 'setFanB'

export interface User {
  id: string
  email: string
  name: string
  roles: string[]
  createdAt: string
}

export interface AuthPayload {
  token: string
  tokenType: 'Bearer'
  /** Returned by login/register; rotated by /auth/token/refresh. */
  refresh_token: string
  user: User
}

export interface Machine {
  id: string
  name: string
  identifier: string
  /** Effective status (offline derived from lastSeenAt). */
  status: MachineStatus
  /** Raw status the device last reported. */
  reportedStatus: MachineStatus
  lastSeenAt: string | null
  secondsSinceLastSeen: number | null
  createdAt: string
  updatedAt: string
  owner: string | null
}

/**
 * Desired control state saved for a machine (GET/PUT /api/machines/{id}/controls).
 *
 * This is operator INTENT, not execution: the firmware does not act on it yet.
 * Telemetry remains the only proof of what the hardware actually did.
 */
/** `pending` until a device command_ack arrives (accepted | rejected). */
export type MachineCommandAckState = 'pending' | 'accepted' | 'rejected'

export interface MachineControlAck {
  command: MachineCommandType
  value: number | null
  state: MachineCommandAckState
  sentAt: string
  acknowledgedAt: string | null
  /**
   * The device's own rejection text, when the backend carries one.
   * null/absent = the API did not expose a reason (say so, never guess).
   */
  reason?: string | null
}

/** What the machine last REPORTED (telemetry) — never what was clicked. */
export interface MachineControlApplied {
  machineStatus: string
  /**
   * Applied fan duty at the Mega, percent; null = not reported.
   * Linked fans: the single duty. Unlinked: the higher of A and B (fanSpeed).
   */
  fanPercent: number | null
  /** Applied duty of fan A, percent; null = not reported. */
  fanAPercent: number | null
  /** Applied duty of fan B, percent; null = not reported. */
  fanBPercent: number | null
  /** Applied motor speed, percent; null = not reported. */
  motorPercent: number | null
  temperatureC: number | null
  targetTemperatureC: number | null
  heaterOn: boolean | null
  motorOn: boolean | null
  fanOn: boolean | null
  sampledAt: string | null
}

export interface MachineControlDispatchCommand {
  command: MachineCommandType
  value: number | null
  /** sent = guard passed + broker accepted; not_sent = machine offline. */
  state: 'sent' | 'rejected' | 'unavailable' | 'not_sent'
  commandId: string | null
  error: string | null
}

/** Outcome of the commands this PUT produced (not a measurement). */
export interface MachineControlDispatch {
  state: 'sent' | 'offline' | 'unchanged' | 'partial'
  commands: MachineControlDispatchCommand[]
}

export interface MachineControls {
  fanOn: boolean
  motorOn: boolean
  heaterOn: boolean
  /**
   * True = one duty drives both fans (setFan). False = fan A and fan B are
   * saved and dispatched separately (setFanA / setFanB). Default true.
   */
  fanLinked: boolean
  /** Desired heater target in °C; null = none set. */
  targetTemperatureC: number | null
  /** Desired cooling fan duty in percent (0–100); null = none set. */
  fanPercent: number | null
  /** Desired duty of fan A, percent; null = none set. */
  fanAPercent: number | null
  /** Desired duty of fan B, percent; null = none set. */
  fanBPercent: number | null
  /** Desired stepper speed in percent of full scale (1–100); null = none set. */
  motorSpeed: number | null
  /** Desired stepper travel in steps (reserved for the move-N-steps work). */
  motorSteps: number | null
  updatedAt: string | null
  applied: MachineControlApplied
  /** Latest ack per command type, keyed by the wire command name. */
  acks: Record<string, MachineControlAck>
  /** Present only on the PUT response that produced commands. */
  dispatch: MachineControlDispatch | null
}

/** Partial update accepted by PUT /api/machines/{id}/controls. */
export type MachineControlsPatch = Partial<
  Pick<
    MachineControls,
    | 'fanOn'
    | 'motorOn'
    | 'heaterOn'
    | 'fanLinked'
    | 'targetTemperatureC'
    | 'fanPercent'
    | 'fanAPercent'
    | 'fanBPercent'
    | 'motorSpeed'
  >
>

/**
 * One Mega fault code with its text, built from the backend's single
 * FaultCodeTable. `code` 0 is the device's own "no fault" report.
 */
export interface MachineFault {
  code: number
  title: string
  meaning: string
  safeUserActions: string[]
}

export interface MachineTelemetry {
  id: string
  machineId: string
  temperature: number | null
  targetTemperature: number | null
  heaterState: boolean | null
  motorState: boolean | null
  motorSpeed: number | null
  fanState: boolean | null
  /**
   * Applied fan duty in percent (0-100); null = not reported.
   * Contract: this is max(fanSpeedA, fanSpeedB) — the fans keep one field too.
   */
  fanSpeed: number | null
  /** Applied duty of fan A, percent; null = not reported. */
  fanSpeedA: number | null
  /** Applied duty of fan B, percent; null = not reported. */
  fanSpeedB: number | null
  /** Mega FaultCode 0-6; null = the device did not report a code (never 0). */
  faultCode: number | null
  /** The table entry for `faultCode`; null = nothing reported. */
  fault: MachineFault | null
  filamentSpeed: number | null
  filamentDiameter: number | null
  energyConsumption: number | null
  /** Free-form future sensor channels (JSONB). */
  extra: Record<string, unknown> | null
  recordedAt: string
}

export interface MachineSession {
  id: string
  machineId: string
  operator: string | null
  startedAt: string
  endedAt: string | null
  status: SessionStatus
  materialInput: number | null
  materialOutput: number | null
  durationMinutes: number | null
  notes: string | null
}

export interface FilamentProduction {
  id: string
  sessionId: string
  batchCode: string
  diameterTarget: number
  diameterActual: number | null
  diameterSamples: number[] | null
  weightGrams: number | null
  lengthMeters: number | null
  durationMinutes: number | null
  material: string
  color: string
  colorHex: string
  quality: FilamentQuality
  notes: string | null
  producedAt: string
}

export interface RecyclingRecord {
  id: string
  sessionId: string
  machineId: string
  inputMaterial: string | null
  inputMassGrams: number | null
  outputMaterial: string | null
  outputMassGrams: number | null
  durationMinutes: number | null
  avgTemperature: number | null
  notes: string | null
  recycledAt: string
}

export interface RecyclingTotals {
  records: number
  inputGrams: number | null
  outputGrams: number | null
}

export interface MachineStatusView {
  machineId: string
  identifier: string
  name: string
  status: MachineStatus
  reportedStatus: MachineStatus
  lastSeenAt: string | null
  secondsSinceLastSeen: number | null
}

export type AlertSeverity = 'info' | 'warning' | 'error' | 'success'

/** Client-side alerts — DERIVED from real machine state, never fabricated. */
export interface MachineAlert {
  id: string
  severity: AlertSeverity
  title: string
  message: string
  date: string
  read: boolean
  /** Derived from the current machine state (fault, offline, stale, mismatch). */
  live?: boolean
  /** Read from stored session history — never presented as current state. */
  history?: boolean
}

/** GET /api/machines/{id}/dashboard — one round trip for the dashboards. */
export interface MachineDashboardView extends Machine {
  telemetry: MachineTelemetry | null
  activeSessionId: string | null
  activeSession: MachineSession | null
  /** oldest → newest (chart order) */
  recentTelemetry: MachineTelemetry[]
  recyclingTotals: RecyclingTotals
}

type CommandDelivery = 'published_to_broker' | 'buffered_not_sent'

/** POST /api/machines/{id}/commands — 202 response. */
export interface MachineCommandResult {
  machineId: string
  identifier: string
  command: MachineCommandType
  value: number | null
  topic: string
  accepted: boolean
  /** Audit-row correlation id; device acks reference it. */
  commandId: string
  /** Broker acceptance only — never proof of physical execution. */
  delivery: CommandDelivery
  /**
   * False on the immediate 202. True only after the backend matched a real
   * MQTT command_ack for this command id and machine to the audit row.
   */
  deviceAcknowledged: boolean
  sentAt: string
  expiresAt: string
}

/* ------------------------------------------------------------------
 * AI assistant (read-only agent) — POST /api/agent/chat and the two
 * conversation DELETE routes. Exactly five read-only tools exist
 * server-side; there is no write/command tool and no conversation-list
 * endpoint (conversations are only referenced by the id returned below).
 * ------------------------------------------------------------------ */

/**
 * Metadata about one tool call the assistant made. The backend only ever
 * sends `{ name, summary }` — never raw tool payloads: `summary` is
 * `"<tool>: N row(s)"` or `"<tool>: <CODE>"`.
 */
export interface AgentToolCall {
  name: string
  summary: string
}

interface AgentAssistantMessage {
  id: string
  role: 'assistant'
  content: string
  toolCalls: AgentToolCall[]
  createdAt: string
}

/** `meta.usage` of the chat response (wire keys: input/output). */
export interface AgentUsage {
  input: number
  output: number
}

export interface AgentChatResponse {
  conversationId: string
  message: AgentAssistantMessage
  /** null when the backend omitted/unusable `meta.usage`. */
  usage: AgentUsage | null
}

/** DELETE /api/agent/conversations/{id} */
export interface AgentConversationDeleted {
  deleted: true
  conversationId: string
}

/** DELETE /api/agent/conversations */
export interface AgentConversationsDeleted {
  deleted: true
  count: number
}
