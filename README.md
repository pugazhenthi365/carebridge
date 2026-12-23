# CareBridge

[![CI](https://github.com/pugazhenthi365/carebridge/actions/workflows/ci.yml/badge.svg)](https://github.com/pugazhenthi365/carebridge/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![Node.js](https://img.shields.io/badge/Node.js-22-339933?logo=node.js&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)
![Tests](https://img.shields.io/badge/tests-224%20unit%2Fintegration%20%2B%2020%20E2E-success)

**A multi-tenant customer support and operations platform: a full-stack SaaS built end to end, with real
authentication, authorization, background jobs and automated tests.**

Companies (organizations) run their own help desk on one shared platform. Customers raise tickets through a portal.
Agents work a queue with public replies and **private internal notes**. Team leads route work. Managers track
**SLA compliance** on a dashboard. Admins configure business hours, holidays and SLA targets. Every organization's
data is isolated, and every administrative change is recorded in an audit log.

![Agent ticket view: conversation, internal note, properties and SLA panel](docs/screenshots/agent-ticket.png)

| The customer sees the same ticket, without internal notes | Manager dashboard |
| --- | --- |
| ![Customer view of the same ticket](docs/screenshots/customer-ticket.png) | ![Manager dashboard](docs/screenshots/manager-dashboard.png) |
| **Admin: SLA targets, business hours, holidays** | **Responsive: ticket queue on a phone** |
| ![Admin settings](docs/screenshots/admin-settings.png) | <img src="docs/screenshots/mobile-queue.png" width="260" alt="Ticket queue on a phone"> |

---

## Highlights

These are the engineering problems this project solves, each one implemented and covered by tests:

- **Tenant isolation in three layers.** Every request is checked for an active membership in the organization in
  the URL. Every query is filtered by that organization. Composite foreign keys make cross-tenant rows impossible even
  if application code had a bug. A dedicated test suite attacks it from both directions.
- **Private notes that can never leak.** Internal notes are excluded in the database query *and* by a whitelist
  response builder. Each layer has its own test. End-to-end tests read the raw API response and the customer's screen.
- **SLA engine in business time.** Deadlines count only working minutes in the organization's time zone and skip
  weekends and holidays. They stay correct across daylight-saving changes, built on `Intl` with no date library. The
  clock pauses while waiting on the customer and the deadline extends on resume.
- **Background jobs without Redis.** A PostgreSQL job queue uses `FOR UPDATE SKIP LOCKED`, exponential back-off
  retries, dead-lettering and stuck-job recovery. Jobs are written in the same transaction as the change (transactional
  outbox), so an email is queued if and only if the reply was saved. A test proves several workers never send twice.
- **Race conditions handled, not hoped away.** Row locks keep the last admin from being removed (measured: without
  the lock, 19 of 20 concurrent races left an organization with no admin). Ticket numbers are race-free per
  organization. Single-use tokens use atomic conditional updates.
- **Security by default.** scrypt password hashing. Server-side sessions in HTTP-only, SameSite cookies. CSRF Origin
  checks. Rate limiting. No account enumeration. Uploads are checked by their content (magic numbers), not the file
  name. A strict Content-Security-Policy is verified by an end-to-end test against the production build.
- **Accessible and responsive.** Automated axe (WCAG 2.1 AA) scans show zero violations. Keyboard skip link and focus
  management. The chart has a table alternative. Tested on a phone-sized viewport.

## Features by role

| Role | What they can do |
| --- | --- |
| **Customer** | Join an organization's portal, open tickets with attachments, follow the conversation, reply, get email updates. |
| **Support Agent** | Work the queue (views, filters, search), take tickets, reply publicly or add internal notes, change status and priority, see SLA timers, get in-app notifications. |
| **Team Lead** | Everything an agent can do, plus assign anyone, route tickets to teams and manage the members of their own teams. |
| **Manager** | Dashboard (volume, backlog, SLA compliance, agent and team workload), invite staff, manage teams, read the audit log. |
| **Admin** | Everything, plus organization settings, customer sign-up switch, SLA targets per priority, business hours and holidays. |

One account can belong to several organizations with a different role in each.

## Tech stack

| Layer | Technologies |
| --- | --- |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS 4, shadcn/ui, TanStack Query, React Router, React Hook Form, Zod |
| Backend | Node.js 22, Express 5, Prisma 7 (pg driver adapter), PostgreSQL 16, pino |
| Background work | Separate worker process with a PostgreSQL-backed job queue (no Redis) |
| Testing | Vitest, Supertest (against a real PostgreSQL), Testing Library, Playwright, axe-core |
| Delivery | GitHub Actions CI, Vercel (web), Render (API), Neon (PostgreSQL) |

Monorepo with npm workspaces. Validation schemas, roles and the permission map live in `packages/shared` and are used
by both the browser and the API, so the rules are defined once.

## Architecture

```mermaid
flowchart LR
  B[Browser<br/>staff and customers] -->|"pages + /api (same origin)"| V[Vercel<br/>React app]
  V -->|rewrite /api/*| A[Render<br/>Express API]
  A -->|Prisma| D[(Neon PostgreSQL<br/>data, sessions, job queue,<br/>attachments)]
  W[Worker<br/>emails, SLA monitor,<br/>housekeeping] -->|SKIP LOCKED| D
  W --> M[SMTP provider]
  S[packages/shared<br/>Zod schemas, roles,<br/>permission map] -.-> V
  S -.-> A
```

The browser always calls `/api` on its own origin (Vite proxy locally, Vercel rewrite in production). The session
cookie is therefore first-party, so it works in browsers that block third-party cookies.

**How every organization-scoped request is authorized:**

```mermaid
flowchart TB
  R[Request /api/orgs/:orgId/...] --> AU[authenticate<br/>session cookie -> user]
  AU --> OC[orgContext<br/>active membership in :orgId? else 404]
  OC --> P[requirePermission<br/>role allowed? else 403]
  P --> S[Service rules<br/>organization-filtered queries, customer visibility,<br/>rank rules, last-admin lock]
  S --> DB[(PostgreSQL)]
```

**Data model (main entities):**

```mermaid
erDiagram
  USER ||--o{ MEMBERSHIP : has
  ORGANIZATION ||--o{ MEMBERSHIP : has
  ORGANIZATION ||--o{ TEAM : has
  TEAM ||--o{ TEAM_MEMBER : has
  MEMBERSHIP ||--o{ TEAM_MEMBER : in
  ORGANIZATION ||--o{ CUSTOMER : has
  CUSTOMER ||--o{ TICKET : raises
  TICKET ||--o{ TICKET_MESSAGE : conversation
  TICKET ||--o{ TICKET_EVENT : history
  TICKET_MESSAGE ||--o{ TICKET_ATTACHMENT : files
  ORGANIZATION ||--o{ SLA_POLICY : targets
  ORGANIZATION ||--o{ BUSINESS_HOURS : calendar
  ORGANIZATION ||--o{ HOLIDAY : calendar
  ORGANIZATION ||--o{ AUDIT_LOG : records
  USER ||--o{ NOTIFICATION : receives
```

## Testing

| Suite | Tests |
| --- | --- |
| API integration tests (Supertest, real PostgreSQL) | 176 |
| Shared rules and schemas | 26 |
| Web components and pages | 19 |
| Worker | 3 |
| **Playwright end-to-end** (production build, desktop + mobile, accessibility, CSP) | 20 |

The tests cover tenant isolation from both directions, note privacy layer by layer, concurrent races, SLA maths across
time zones and DST, job-queue concurrency and retries, and full user journeys for every role. Security-critical rules
were checked by deliberately breaking them and confirming the tests fail.

GitHub Actions runs everything on every push: it checks the migrations match the schema, then typecheck, unit and
integration tests, build and end-to-end tests.

## Run it locally

Prerequisites: **Node.js 22** and **PostgreSQL 16** (installed locally, or `docker compose up -d`).

```bash
git clone https://github.com/pugazhenthi365/carebridge.git
cd carebridge
npm install
cp apps/api/.env.example apps/api/.env      # Windows: copy apps\api\.env.example apps\api\.env
# edit DATABASE_URL in apps/api/.env if your PostgreSQL user/password differ from postgres/postgres
# set RUN_WORKER_IN_PROCESS=true to run emails and SLA checks inside the API

npm run db:migrate                          # create the tables
npm run db:seed -w @carebridge/api          # demo organization, users and tickets

npm run dev:api                             # API on http://localhost:4000
npm run dev:web                             # app on http://localhost:5173
```

Open **http://localhost:5173**. In development, emails are printed in the API terminal (no SMTP needed).

### Demo accounts

Organization **Acme Support**. Password for every account: **`Demo-pass-123`**

| Role | Email |
| --- | --- |
| Admin | admin@demo.carebridge.dev |
| Manager | manager@demo.carebridge.dev |
| Team Lead | lead@demo.carebridge.dev |
| Support Agent | agent@demo.carebridge.dev |
| Customer | customer@demo.carebridge.dev |

**Try this:** sign in as the agent, open *"Export to CSV is missing columns"* and add an internal note. Then sign in as
the customer in a private window and open the same ticket. The note is not there.

`npm run db:seed -w @carebridge/api -- --reset` restores the demo data.

### Running the tests

```bash
# disposable databases; names must contain "test" / "e2e" because the tests wipe them
psql -U postgres -c "CREATE DATABASE carebridge_test;"
psql -U postgres -c "CREATE DATABASE carebridge_e2e;"

npm test                                    # unit + integration tests, all packages
npm run typecheck
npx playwright install chromium             # once
npm run test:e2e -w @carebridge/web         # end-to-end tests
```

## Deployment

The repository is ready for **Neon + Render + Vercel**, all of which have free tiers:

1. **Neon:** create a database. Copy the **pooled** connection string and the **direct** one.
2. **Render:** *New → Blueprint*, select this repository (`render.yaml`). Enter `DATABASE_URL` (pooled),
   `DIRECT_DATABASE_URL` (direct), `WEB_APP_URL` (your Vercel URL) and SMTP settings. Migrations run automatically on
   start; the health check is `/api/health`.
3. **Vercel:** in `apps/web/vercel.json`, replace `YOUR-RENDER-SERVICE` with your Render host. Then import the
   repository with **Root Directory `apps/web`**. Build commands, SPA routing and security headers are already
   configured.
4. Set `WEB_APP_URL` on Render to the final Vercel URL and redeploy.

On Render's free plan the job runtime runs inside the API (`RUN_WORKER_IN_PROCESS=true`). A dedicated worker service
is prepared in `render.yaml` for paid plans. The free plan sleeps after about 15 minutes of inactivity, so the first
request then takes a while.

<details>
<summary><b>Environment variables (API)</b></summary>

| Variable | Default | Description |
| --- | --- | --- |
| `DATABASE_URL` | required | PostgreSQL connection string (Neon: pooled URL). |
| `DIRECT_DATABASE_URL` | — | Neon direct URL; used for migrations when set. |
| `SHADOW_DATABASE_URL` | — | Empty scratch database, only for `prisma migrate diff`. |
| `WEB_APP_URL` | `http://localhost:5173` | Public web URL: links in emails and the allowed Origin. |
| `CORS_ORIGINS` | — | Extra allowed origins, comma-separated. |
| `PORT` | `4000` | HTTP port. |
| `NODE_ENV` | `development` | `production` enables secure cookies. |
| `TRUST_PROXY` | `0` | Number of proxies in front of the API (`2` behind Vercel + Render). |
| `SESSION_IDLE_DAYS` / `SESSION_ABSOLUTE_DAYS` | `7` / `30` | Session lifetimes. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` | empty / `587` | Email. Empty `SMTP_HOST` logs emails instead. |
| `RUN_WORKER_IN_PROCESS` | `false` | Run background jobs inside the API process. |
| `LOG_LEVEL` | `info` | Log level. |

The worker (`apps/worker/.env`) uses the same `DATABASE_URL`, `WEB_APP_URL` and `SMTP_*`, plus
`WORKER_POLL_INTERVAL_MS`. The web app needs no runtime variables.
</details>

<details>
<summary><b>Troubleshooting</b></summary>

| Symptom | Fix |
| --- | --- |
| `Authentication failed against the database server` | The password in `DATABASE_URL` (`apps/api/.env`) does not match your PostgreSQL password. |
| Sign-in shows "Something went wrong", `/api/health` says database unreachable | PostgreSQL is not running, or `DATABASE_URL` points to the wrong host or port. |
| Emails or SLA breach alerts never appear | Set `RUN_WORKER_IN_PROCESS=true` or run `npm run dev:worker`. Without `SMTP_HOST`, emails are only logged. |
| Login works locally but not in production | `WEB_APP_URL` must equal the Vercel URL exactly; `TRUST_PROXY=2`. |
| Playwright cannot find a browser | `npx playwright install chromium`. |
</details>

## Repository layout

```
apps/
  api/       Express REST API, Prisma schema and migrations, job runtime, seed script
  web/       React app (customer portal + staff workspace) and Playwright E2E tests
  worker/    Background worker process
packages/
  shared/    Zod schemas, roles, permission map and ticket/SLA rules used by web and API
docs/        Screenshots used in this README
```

## Author

Built by **Pugazh** ([@pugazhenthi365](https://github.com/pugazhenthi365)).
