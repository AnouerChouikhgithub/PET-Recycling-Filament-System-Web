# 3awedlou · Web app

Dashboard for the 3awedlou smart PET recycling machine.

Built with **React 18 + Vite 5 + TypeScript** — no UI framework, custom design
system in `src/styles` (brand green identity). It talks to the same Symfony
backend as the mobile app: one API, one JWT scheme, one contract (the backend
README is the contract).

Repository map and the honest state of every part:
[https://github.com/AnouerChouikhgithub/pet-recycling-filament-system/blob/main/docs/PROJECT-OVERVIEW.md](https://github.com/AnouerChouikhgithub/pet-recycling-filament-system/blob/main/docs/PROJECT-OVERVIEW.md).

## Run it

1. Start the Symfony backend (`../PET-Recycling-Filament-System-Backend/README.md`)
   — by default on `http://127.0.0.1:8000`.
2. Create `.env` from `.env.example`:

   ```ini
   VITE_API_BASE_URL=http://127.0.0.1:8000/api
   VITE_REALTIME_URL=
   VITE_ENVIRONMENT=development
   ```

3. `npm ci && npm run dev` → http://localhost:5173

Dev accounts come from the backend **demo fixtures** (development only).
The fixture load takes their password from `DEV_FIXTURE_PASSWORD`; no password
lives in any repository. The backend must point at `db_3awedlou_demo`.

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server on :5173 |
| `npm run build` | Production build into `dist/` |
| `npm run preview` | Preview the production build |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Vitest + React Testing Library (jsdom) |
| `npm run test:e2e` | Playwright browser smoke test (needs `npm run dev` running) |

## Screens and backend calls

| Screen | Route | Backend calls |
|---|---|---|
| Login / register | auth gate (no route) | `POST /auth/login`, `POST /auth/register`, `GET /me` on restore |
| Dashboard | `#/dashboard` | `GET /machines`, `GET /machines/{id}/dashboard`, `GET /machines/{id}/controls`, `GET /machines/{id}/sessions` — 3 s poll while visible |
| Machine | `#/machine` | dashboard + `GET`/`PUT /machines/{id}/controls` (fan A/B + linked fans, motor speed, heater target and On/Off) + `POST /machines/{id}/commands` — 3 s poll, refreshed right after every command |
| AI assistant | `#/agent` | `POST /agent/chat`, `DELETE /agent/conversations/{id}`, `DELETE /agent/conversations` |
| Recycling | `#/recycling` | `GET /machines/{id}/recycling` (totals), sessions + production lists |
| Filament | `#/filament` | `GET /machines/{id}/production` |
| Impact | `#/impact` | `GET /machines/{id}/recycling` (measured totals + estimates) |
| History | `#/history` | `GET /machines/{id}/sessions`, production, telemetry history |
| Settings | `#/settings` | `GET /me` (session restore) + dashboard telemetry from context |
| Notifications | shell panel | derived client-side from dashboard + recent sessions |

## Hardware contract (web side)

| Field | Contract | What the web app does |
|---|---|---|
| `setMotorSpeed` / telemetry `motorSpeed` | percent, 0–100 (100 % = 2500 steps/s) | 0–100 gauge, `%` unit; command input validated 1–100 whole percent |
| Motor speed `0 %` | rejected by the firmware | reported as rejected (with the reason); Pause/Stop are offered instead |
| `setTargetTemperature` | 20–260 °C whole degrees | Temperature target card: Apply saves the value and always dispatches `setTargetTemperature` (never starts the heater); On is disabled until a target is saved |
| `setFan` | percent 0–100, both fans | "Speed applies to both fans" checked: one duty, `setFan` |
| `setFanA` / `setFanB` | percent 0–100, each fan | "Speed applies to both fans" unchecked: two inputs, `setFanA` and `setFanB` (the PUT also carries `fanPercent = max(A, B)` to keep `fanSpeed` consistent) |
| telemetry `faultCode` | Mega `FaultCode` 0–6; **absent = not reported, never 0** | named on the fault card with the “what to do” steps the backend publishes from its single `FaultCodeTable`; a missing code says “not reported” instead of assuming 0 (no fault) |
| `deviceAcknowledged` | `false` on the immediate 202; `true` only after a real MQTT `command_ack` | rendered only when the API reports `true`; otherwise the missing channel is stated |
| Unreported telemetry channel | absent, not `0` | “Not reported”, never `0`/`off` |

## Honesty rules in the UI

* **Unreported is not zero.** A telemetry channel stays `null` unless the sample
  is fresh; the UI shows “Not reported” (gauges, stat cards, tables) and never
  invents `0`/`off`. A stale sample is ignored rather than presented as current.
* **Units come from the contract.** `setMotorSpeed` and telemetry `motorSpeed`
  are **percent, 0–100** (100 % = 2500 steps/s; only the ESP32 gateway converts
  to steps). The gauge spans 0–100 and the command input is validated 1–100 as
  whole percent. A 0 % command is rejected by the firmware, so it is reported as
  rejected — never silently dropped and never turned into a stop on the user's
  behalf.
* **Commanded is not measured.** Both fans and the stepper are open-loop
  outputs with no tachometer and no encoder. Their numbers are labelled
  "commanded"; the UI never says a fan spins or that the motor is connected.
  A device rejection is shown with its own reason text when the API carries
  one, and says plainly when it does not.
* **Each card applies on its own.** Cooling fans, stepper speed and temperature
  target each have an Apply button and show "edited, not applied" until it is
  pressed. Apply sends the value only — it never starts the heater or resumes
  the motor; On/Off keep their own meaning.
* **Totals are measured only.** PET/filament totals come from recycling records
  and production weights; a missing weight is excluded and labelled, not counted
  as zero. Bottle counts and CO₂e are explicitly estimates.
* **Broker acceptance ≠ execution.** Command feedback distinguishes exactly
  what the API returns: **sending**, **published to the broker**, **queued (not
  sent)**, **acknowledged** (only when `deviceAcknowledged` is true), **rejected**
  (with the backend's own reason) and **no answer**. The immediate 202 always
  carries `deviceAcknowledged: false`, and no API endpoint returns the audit
  row, so a later device acknowledgement or device rejection **cannot be
  observed from the web app**. The UI says that instead of inventing one. The
  stop dialog says it cannot confirm heater or spooler state.
* **Polling is labelled polling.** No WebSocket exists; the footer says “API
  refresh 3 s”, never “Live”. The poll pauses while the tab is hidden and backs
  off (3 s → 6 s → … → 60 s) while requests fail.

## Architecture

```text
src/
├── api/
│   ├── client.ts            # fetch + Bearer token + envelope + 401 flow
│   ├── auth.ts              # login / register / me / logout
│   ├── machines.ts          # machines, telemetry, sessions, production, recycling, commands
│   └── agent.ts             # assistant chat + conversation deletes
├── realtime/realtimeService.ts  # 10 s polling + future socket interface
├── types/api.ts             # backend contract types (hand-maintained copy)
├── contexts/                # Auth, Machine, Theme, Toast providers
├── pages/                   # Dashboard, Machine, AgentChat, Recycling, Filament, Impact, History, Settings, Login
├── components/              # layout, ui kit, charts, icons, agent components
├── lib/                     # router, format, csv, freshness, motor speed, command feedback, chat hook, useAsync
└── styles/                  # tokens + component/page styles
```

Key rules:

* **One API contract** — `src/types/api.ts` mirrors the backend README; update
  both clients and the backend together when a field changes.
* **Auth is centralized** — components never read tokens; `api/client.ts`
  attaches the Bearer token, `AuthContext` owns the session, and 401 triggers a
  single logout path.
* **Machine actions are guarded commands** through
  `POST /machines/{id}/commands`; the backend validates state and ranges before
  anything reaches hardware.
* **Realtime is polling today** — `REFRESH_MS = 3_000` in
  `src/realtime/realtimeService.ts`, with a growing wait on errors. A configured
  `VITE_REALTIME_URL` is kept as a future socket target and never disables
  polling; `connect()` is a no-op.

## Data flow

```text
Machine → Arduino Mega → ESP32 → MQTT broker → Symfony consumer → PostgreSQL
PostgreSQL → Symfony API → this app (3 s polling)
Commands: browser → Symfony (guard → audit → MQTT) → ESP32 → Mega → machine
```

Web/Mobile never talk to MQTT, to the machine, or to each other; Symfony is the
single backbone. MQTT was exercised here against the local loopback broker with
the device simulator (2026-12-01); it has never run against real hardware.

## Status

`Implemented` = code plus a passing test or verified local run.
`Prepared` = code exists but is exercised only by fakes/mocks.
`Future` = not implemented.

| Area | State |
|---|---|
| Auth screens + session restore | Implemented |
| Dashboard, machine, recycling, filament, impact, history, settings | Implemented |
| Null/stale telemetry handling and percent motor speed | Implemented (unit tests + a verified browser walk against the real API) |
| Guarded command UI with honest feedback states | Implemented for session, fan A/B, motor-speed and heater-target commands; a device ack/rejection is stored and shown with its age, and says so when the API carries no reason |
| Real-backend verification of the screens | **Verified 2026-12-01** — Symfony backend + `bin/device-simulator.php` on loopback; all eight screens loaded, seven with real API data and the assistant with the backend's `AGENT_DISABLED` |
| AI assistant screen (non-streaming, explicit retry) | Prepared — mocked API tests only; no live provider |
| Realtime transport | Future — 10 s polling is implemented and labelled |
| Browser smoke test | **Verified** — `npx playwright test` 2/2 pass against the real backend (login surface + signed-in walk of all eight screens) |
| Refresh-token storage/rotation/logout revocation | Future by design — the web keeps only the short-lived access token and logs out on 401; cookie-based refresh is not implemented |

## Prerequisites

| Tool | Version |
|---|---|
| Node.js | 24 in CI; the checks recorded below ran locally on Node 22.23.3 (no `engines` field is declared) |
| npm | 11 in CI (npm 10's Arborist crashes on current registry peers); the local run used npm 10.9.9 |

## Configuration

| Variable | Required | Default | Meaning |
|---|---|---|---|
| `VITE_API_BASE_URL` | yes | `http://127.0.0.1:8000/api` | Symfony API base (same backend as mobile) |
| `VITE_REALTIME_URL` | no | empty | Future socket target only; polling continues regardless |
| `VITE_ENVIRONMENT` | no | `development` | Footer label and log verbosity |

`VITE_*` values are embedded in the bundle at build time: never put credentials
there. Local overrides go in `.env` (git-ignored); committed `.env.example` holds
placeholders.

## Testing and quality

```bash
npm ci               # lockfile install (must succeed — CI runs it)
npm run typecheck    # tsc --noEmit
npm test             # vitest run: 14 files / 163 tests
npm run build        # vite build (verifies bundling)
npm run test:e2e     # Playwright, needs a dev server on 127.0.0.1:5173
```

Latest results (2026-12-08): typecheck passes, **163 tests in 14 files pass**,
build succeeds, `npm ci` succeeds. Tests stub `fetch` and never touch the
network; there is no lint step. CI (`.github/workflows/ci.yml`) runs Node 24 +
npm 11, `npm ci`, typecheck, tests and build. The browser smoke test
(`e2e/smoke.spec.ts`) also passes 2/2 against the real backend — see below.

### Browser smoke test — what was actually run

`e2e/smoke.spec.ts` drives a real Chrome with Playwright:

* **Verified 2026-12-01 against the real backend** (`php -S 127.0.0.1:8001 -t
  public` because port 8000 was held by an unrelated container, plus
  `app:mqtt:consume` and `bin/device-simulator.php --machine=3awedlou-001`):
  `npx playwright test` → **2 passed**. It covers the login surface, sign-in
  with the dev fixture account, all eight screens rendering backend data, the
  “API refresh 10 s” footer label, the 1–100 motor input with its 0 %/101 %
  rejections, and the unsupported-fan statement.
* **Also observed directly against that API:** every endpoint the screens call
  answered `200` (`/me`, `/machines`, dashboard, sessions, recycling,
  production, telemetry); `setMotorSpeed 42` returned `202
  published_to_broker` and the simulator then reported `motorSpeed 42`;
  `setMotorSpeed 0` and `setFan 80` were accepted by the API (202,
  `deviceAcknowledged: false`) and rejected by the device
  (`ack_status = rejected` on the audit row).
* **Fan A/B controls, 2026-12-08:** checked in Chrome against a temporary
  contract-shaped test API (outside the repo, no hardware): the three Apply
  buttons, the "Speed applies to both fans" checkbox (one input), the two
  inputs when unchecked, the "edited, not applied" line, the PUT body
  (`fanLinked: false, fanAPercent: 80, fanBPercent: 45, fanPercent: 80`), the
  fan A/B acks with age, the disabled heater On with its reason, and fan A/B on
  the Home dashboard; both themes rendered. The local backend could not be used
  for this check: its new fan columns exist in the entity but the migration is
  not applied, so every machine call returns `500`.
* **Still not observable from the web app:** the `acknowledged` feedback
  phase, because the 202 always reports `deviceAcknowledged: false` and no
  endpoint returns the audit row; a live assistant answer, because that backend
  has `AGENT_ENABLED` off and `/agent/chat` returns `404 AGENT_DISABLED` (the
  screen states it); and any hardware behaviour. The screens were separately
  exercised with **stubbed API responses** (command phases, offline state,
  dark/light, 390 px width) — a UI check, not an integration test; that stub is
  not committed.
* `npm run test:e2e` is **not wired into CI** (it needs a browser and a running
dev server).

Manual check of every relative README link/path:

```bash
node scripts/check-readme-links.mjs
```

## AI assistant (web)

The assistant is a read-only chat screen (`#/agent`). It uses the normal user
JWT; no provider key reaches the browser. It can read machines, telemetry,
events, fault codes and the activity log; there is no write tool and the screen
never imports the machine-command API.

Backend requirements:

1. `AGENT_ENABLED=true` in the backend `.env.local`.
2. Agent migrations applied.
3. `ANTHROPIC_API_KEY` in the backend `.env.local` for real answers (otherwise
   `503 AGENT_LLM_UNAVAILABLE`).

Behaviour: one in-flight turn, no automatic retry (retry is an explicit button),
typed notices for validation/rate limit/daily cap/provider/disabled, and 404
disables the surface only when the payload carries `AGENT_DISABLED`. Messages
are capped at 4000 characters; answers are not streamed. No live provider call
has ever been made from this project, so real answer quality is unverified.

## Project structure

```text
.
├── docs/screenshots/        # committed UI captures (README gallery)
├── e2e/                     # Playwright browser smoke test
├── scripts/                 # README link checker
├── src/                     # app source (see Architecture)
├── index.html
├── package.json
├── playwright.config.ts
├── tsconfig.json
├── vite.config.ts
├── vitest.config.ts
└── README.md
```

## Screenshots

**Every picture below is demo data**, not the real machine. The captured
screen is `Simulator 001 (demo) · sim-001` from the `db_3awedlou_demo` database
(3 sessions, 1.9 kg PET, 0.9 kg filament, one session running). No picture
shows readings that the machine did not report.

| Dark | Light |
|---|---|
| ![Home, demo data, dark theme](docs/screenshots/home-dark.png) | ![Home, demo data, light theme](docs/screenshots/home-light.png) |
| ![Machine, demo data, dark theme](docs/screenshots/machine-dark.png) | ![Machine, demo data, light theme](docs/screenshots/machine-light.png) |
| ![Recycling, demo data, dark theme](docs/screenshots/recycling-dark.png) | ![Recycling, demo data, light theme](docs/screenshots/recycling-light.png) |
| ![Impact, demo data, dark theme](docs/screenshots/impact-dark.png) | ![Impact, demo data, light theme](docs/screenshots/impact-light.png) |

Captured 2026-12-08 with Playwright against `db_3awedlou_demo`; the demo
database was reloaded minutes before the capture, so the timestamps are fresh.
There is no automated screenshot export in the repository: the capture script
was temporary and deleted after the run.

The real machine cannot be used for a gallery: it currently reports a sensor
fault, so its screens show "Not reported" in most cards.

## Security notes

* The **access token is stored in `localStorage`**, so any XSS on the origin can
  read it. The backend returns a refresh token but this client deliberately does
  **not** store or use one: on 401 it ends the session (local token cleared),
  and logout clears only that access token. Cookie-based refresh with
  server-side revocation is **Future**, not a hidden behaviour.
* Auth surface is rate-limited by the backend: login 5/5 min per IP in
  production (unlimited in dev/test), register 3/10 min, refresh 30/5 min.
* `VITE_*` values are public by construction. Never put tokens, broker
  credentials or JWT keys in this repository.
* The backend dev broker is plaintext loopback only; never expose it.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| API unreachable | Backend not running / wrong base URL | Start the backend and check `VITE_API_BASE_URL` |
| CORS error on login | Backend origin regex too narrow | Match the Vite origin in backend `CORS_ALLOW_ORIGIN` |
| `npm install` Arborist crash | npm 10 peer resolution bug | Use npm 11 (`npm install -g npm@11`) |
| Login returns `429` | Rate limit | Wait `Retry-After`, or relax the limiter in local backend config |
| `EADDRINUSE` on 5173 | Port occupied | Stop the other process or run Vite on another port |
| Gauges show “Not reported” | No fresh telemetry | Expected; the device has not reported, or the sample is stale |
| `deviceAcknowledged` is always `false` | The immediate 202 never carries an ack, and no endpoint returns the audit row | Expected; confirm the result from fresh telemetry |
| Motor speed gauge shows “Not reported” | The current hardware does not publish `motorSpeed` | Expected; the channel is accepted and stored but not reported yet |
| Fan A and fan B fields are missing | "Speed applies to both fans" is checked | Uncheck it to drive the fans separately |

## Related repositories

* Backend (API/MQTT/agent contract): https://github.com/AnouerChouikhgithub/PET-Recycling-Filament-System-Backend/blob/main/README.md
* Mobile: https://github.com/AnouerChouikhgithub/PET-Recycling-Filament-System-Mobile/blob/main/README.md
* Hardware: https://github.com/AnouerChouikhgithub/pet-recycling-filament-system

## License

TODO(anouer): no LICENSE file exists in this repository — add one.
