# Architecture

How Chapter OS is built, why, and where each new module fits. Decisions referenced as `DL-nnn`
are in [DECISION_LOG.md](DECISION_LOG.md).

## 1. System context

```mermaid
flowchart LR
  subgraph Users
    exec[Executives<br/>President, VP]
    staff[Department staff<br/>Membership, Finance, Secretary]
    member[Members<br/>mostly on phones]
  end
  subgraph Platform
    web[Next.js web app<br/>App Router, PWA shell]
    api[NestJS API<br/>modular monolith]
    db[(PostgreSQL)]
    files[(Object storage<br/>Cloudinary / local disk)]
  end
  exec & staff & member -->|HTTPS| web
  web -->|same-origin rewrite<br/>/api/v1/*| api
  api --> db
  api --> files
  wa([WhatsApp]) -. invite and reset links shared by hand .- staff
```

Not connected, by design: banks, payment gateways, SMS or email providers (DL-015, DL-046). The
system records what happened; it never moves money or sends messages.

## 2. Containers

| Container         | Tech                                                                                                       | Responsibility                                                                                                                            |
| ----------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web`        | Next.js 15 (App Router), React 19, Tailwind 4, Radix primitives, TanStack Query, React Hook Form, Recharts | UI only. Reads permissions from `GET /auth/me` to shape the menu, but every rule is enforced again by the API.                            |
| `apps/api`        | NestJS 11, Prisma 6, Zod 4, argon2, helmet, throttler, event-emitter, exceljs, papaparse                   | All business rules, authorization, validation, audit, persistence.                                                                        |
| `packages/shared` | TypeScript, Zod, libphonenumber-js                                                                         | Contracts shared by web and API: Zod schemas (the DTOs), enums, the permission catalogue and system roles, money, phone and date helpers. |
| PostgreSQL 17     | —                                                                                                          | Single database, shared schema, `tenant_id` on every chapter-owned table. Triggers guard append-only tables.                              |

## 3. Backend structure

### 3.1 Modules

Each NestJS module owns its tables. Other modules call its exported service; they never query its
tables directly (DL-010). `reports` and dashboards are the exception: read-only aggregate queries.

| Module (folder)                | Owns                                                               | Status | Brief-2 module            |
| ------------------------------ | ------------------------------------------------------------------ | ------ | ------------------------- |
| `auth`                         | users, sessions, invitations                                       | Built  | 01                        |
| `policy` (+ guard, decorators) | — (reads roles, permissions, assignments)                          | Built  | 01, §4                    |
| `tenancy`                      | tenants, tenant_counters                                           | Built  | 02                        |
| `units`                        | org_units, unit_assignments, roles, role_permissions               | Built  | 09 (structure)            |
| `audit`                        | audit_logs                                                         | Built  | foundation                |
| `members`                      | members, membership_status_history (M1)                            | Built  | 03                        |
| `imports`                      | imports, import_rows                                               | Built  | 03 (migration of records) |
| `cards`                        | membership_cards                                                   | Built  | 04                        |
| `subscriptions`                | subscription_plans, member_subscriptions, subscription_payments    | Built  | 05                        |
| `meetings`                     | meetings                                                           | Built  | 07                        |
| `attendance`                   | attendance_records                                                 | Built  | 07                        |
| `breakfast`                    | breakfast_events, ticket_types, breakfast_tickets, ticket_payments | M3     | 06                        |
| `follow-ups`                   | follow_ups                                                         | M3     | 08                        |
| `tasks`                        | tasks, task_assignees, task_updates                                | M4     | 10                        |
| `finance`                      | finance_categories, finance_entries                                | M5     | 11                        |
| `announcements`                | announcements                                                      | M5     | 13                        |
| `reports` (+ dashboards)       | — (read-only aggregates)                                           | M5     | 12, 14                    |
| `settings`                     | chapter_settings                                                   | M1     | 02                        |
| `storage`                      | — (files behind an interface)                                      | M1     | foundation                |

Brief-2 §7.5 lists `DepartmentsModule` and `TeamsModule` separately; here both live in `units`,
because departments and teams are one tree (DL-032). It also lists `UsersModule` and
`OrganizationsModule`; those live in `auth` and `tenancy`.

### 3.2 Inside a module

```
src/<module>/
  <module>.module.ts       Nest wiring; exports the service other modules may call
  <module>.controller.ts   HTTP only: route, @RequirePermission, ZodPipe, call service, serialise
  <module>.service.ts      Application service: transactions, policy.assert, audit, events
  <module>.rules.ts        Pure domain rules (status transitions, derived status) — unit-tested
  <module>.serializer.ts   DB row → API shape; field-level privacy applied here
```

Layers stay thin. A pure `*.rules.ts` file appears only when a module has real rules (member
status transitions, payment status derivation); otherwise the service is enough (Brief-2 §16
Rule 5: no unnecessary abstractions).

### 3.3 Request lifecycle

```mermaid
sequenceDiagram
  participant W as Web
  participant G as AuthGuard
  participant C as Controller
  participant S as Service
  participant P as Policy
  participant DB as Postgres
  W->>G: request + access cookie
  G->>G: verify JWT, load actor (user, tenant, active assignments)
  G->>P: route's @RequirePermission key held? (default deny)
  G->>C: allowed
  C->>C: ZodPipe validates body / query
  C->>S: call with actor
  S->>P: record-level check (subtree, self, assignee)
  S->>DB: prisma.forTenant(tenantId) in a transaction
  S->>DB: AuditService.record(tx, …) in the same transaction
  S-->>S: emit domain event after commit
  S->>C: result
  C->>W: serialised, field-filtered response
```

## 4. Cross-cutting concerns

| Concern            | How                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Tenant isolation   | `prisma.forTenant(tenantId)` (`src/prisma/tenant-scope.ts`) injects `tenant_id` into every read, write and filter on tenant-owned models, and refuses queries without it. Cross-chapter access returns 404, never 403, so record existence doesn't leak. Second line: every scoped query runs in a transaction that sets `app.tenant_id` and switches to the non-owner role `chapter_app`, so Postgres row-level security confines members and money tables to that chapter even if a query forgets the filter (DL-075). |
| Authorization      | `can(actor, action, resource)` in `src/policy/policy.ts`; see [RBAC.md](RBAC.md).                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Validation         | Zod schemas from `packages/shared`, applied by `ZodPipe`. The same schemas drive web forms (DL-012).                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Errors             | Always `{ "error": { "code", "message", "details?", "requestId" } }` with stable codes.                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Audit              | Same-transaction rows with before/after JSON; append-only by trigger (DL-019).                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Idempotency        | `idempotency_key` unique per tenant on recording tables; replay returns the original (DL-017).                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Events             | `member.created`, `attendance.recorded`, `payment.recorded`, … emitted after commit (DL-018). Seams for future modules (birthdays, notifications).                                                                                                                                                                                                                                                                                                                                                                       |
| Money and time     | Integer minor units; UTC timestamps, `DATE` for calendar days, chapter timezone for display (DL-016).                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Rate limiting      | Global 300 req/min per IP. Login and invitation acceptance: 30 attempts per IP per 15 min (`LOGIN_RATE_LIMIT`; raised from 5 so an office or venue network is not locked out, DL-078). Failed logins are also limited per phone or email: 10 per 15 min (`LOGIN_IDENTIFIER_LIMIT`), counted in `login_failures` under an HMAC of the identifier, for existing and unknown accounts alike.                                                                                                                                |
| Security headers   | helmet; CORS locked to `WEB_ORIGIN`; httpOnly, SameSite cookies; `COOKIE_SECURE=true` in production.                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Files (built M1)   | `StorageDriver` interface with a local-disk and a private Cloudinary driver, chosen by `STORAGE_DRIVER` (DL-081). Photos are decoded and re-encoded to JPEG, max 800 px, which strips metadata. Staff fetch photos through an authenticated, permission-checked route; HMAC-signed, expiring links exist for people outside the app (card printer).                                                                                                                                                                      |
| Logging (built M1) | `JsonLogger` (no dependency): one JSON line per entry (`LOG_FORMAT=pretty` for local reading), with the request id from an AsyncLocalStorage context. Phone numbers and emails in text are masked; values under keys like password, token, cookie, dob and address are dropped. Each request is logged with method, path (never the query string), status, duration, user and chapter. Request bodies are never logged.                                                                                                  |

## 5. Frontend structure

```
apps/web/src/
  app/(app)/<area>/page.tsx   Authenticated pages; the (app) layout renders the shell
  app/login, accept-invite    Public pages
  components/                 Shell, UI primitives (ui.tsx), shared widgets (charts, forms)
  lib/                        API client, session, TanStack Query hooks, formatting
  middleware.ts               Redirects to /login when the session marker cookie is missing
```

- **Menu follows permissions.** `app-shell.tsx` lists each item with its permission key; items the
  user lacks are hidden. The API remains the authority.
- **Mobile first.** Bottom navigation on phones; tables collapse to cards below `md`; touch
  targets ≥ 44 px; charts lazy-loaded.
- **PWA shell.** Hand-written manifest and a minimal service worker caching the shell and static
  assets. No offline data mode yet; the idempotent API allows an offline check-in queue later.
- **Brand.** Navy and gold, kept as theme tokens in `globals.css` and explained in
  `apps/web/DESIGN.md`, until the chapter's official colours and logo are supplied. Card layout is never generated (Brief-2 Module 04).

## 6. Environments and deployment

| Environment | Web                     | API                                       | Database                                            |
| ----------- | ----------------------- | ----------------------------------------- | --------------------------------------------------- |
| Local       | `pnpm dev` (:3000)      | `pnpm dev` (:4000)                        | Project-local Postgres on :5433, or Docker Compose  |
| CI          | build                   | lint, typecheck, unit + integration tests | Postgres 17 service container                       |
| Production  | Vercel or any Node host | Container (Railway, Render or Fly.io)     | Managed Postgres, EU-West, daily backups (≥ 7 days) |

Deploy steps: `db:deploy` (apply migrations) then `db:sync-roles` (permissions and system roles). The database user in `DATABASE_URL` must own the tables and, for the first deploy, be allowed to create the `chapter_app` role (`CREATEROLE`); otherwise a DBA creates `chapter_app NOLOGIN` and grants it to that user beforehand.
Never `db:seed` in production. Secrets only in environment variables.

## 7. Extension seams for future modules

Brief-2 §6 future modules are anticipated here, not built.

| Future module                 | Seam already in place                                                                                                                                                    |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A — Location-based attendance | `attendance_records.method` includes `geo`; nullable `location` JSON; attendance only references meeting and member, so a geo verifier is a new recorder, not a rewrite. |
| B — Visitors and first-timers | `follow_ups.subject_type`; `breakfast_tickets.attendee_type`; attendance trend series already has a `visitors` field.                                                    |
| C — Birthday automation       | `members.dob`; `member.*` events; a scheduler module would subscribe.                                                                                                    |
| D — AI flyer studio           | Meetings hold theme, speaker and venue; the storage service holds images.                                                                                                |
| E — Business directory        | `members.profession`, `employer`, `professional_category`; `custom_fields`.                                                                                              |
| G — Media centre              | Storage service; links only, no streaming infrastructure.                                                                                                                |
| I — Giving and donations      | Finance categories and the append-only ledger; payment gateways stay out until formally approved.                                                                        |
| J — National administration   | `tenants.parent_tenant_id` + `level` (DL-031); users not bound to one tenant (DL-030).                                                                                   |

## 8. Stack review (Brief-2 Task C)

The Brief-2 stack is sound for a chapter of hundreds of members and one maintainer. Findings:

| #   | Finding                                                                                                                                                                         | Severity | Action                                                                                |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------- |
| 1   | ~~No structured logging or PII redaction.~~ **Fixed in M1** (DL-068). Dates of birth inside free text cannot be told from other dates; only `dob`-named fields are redacted.    | Low      | —                                                                                     |
| 2   | ~~No file upload or storage.~~ **Fixed in M1** (DL-067). A Cloudinary driver exists (DL-081). Remaining: no malware scanning (images are re-encoded instead).                   | Low      | Confirm Q29 before real data.                                                         |
| 3   | **Member status can be set to any value by a plain edit.** No transition rules.                                                                                                 | Medium   | M1: status endpoint, transition table, status history (DL-035).                       |
| 4   | **Row-level security covers members and money tables only.** Other tenant tables rely on the Prisma extension alone; cross-tenant paths (login, provisioning) run as the owner. | Low      | Extend policies table by table if a review asks for it (DL-075).                      |
| 5   | **Browser tests cover six flows only** (login, register member, door check-in, dues payment, ticket payment, import) at 360 px and desktop, in Chromium.                        | Low      | Add flows as screens change; Safari/WebKit if the pilot shows iPhone issues (DL-077). |
| 6   | **shadcn/ui** is used as a pattern (Radix + Tailwind + CVA in `components/ui.tsx`), not via the generator. Fine; no change.                                                     | Info     | —                                                                                     |
| 7   | **Swagger:** OpenAPI is produced from Zod schemas by a script, not `nestjs-zod`. `@nestjs/swagger` serves the UI. Fine.                                                         | Info     | —                                                                                     |
| 8   | **Recharts** is the heaviest web dependency (~100 KB gz). Already lazy-loaded per chart route.                                                                                  | Low      | Keep; check bundle size in M6.                                                        |
| 9   | **Next.js 15 / React 19 / Zod 4 / Tailwind 4** are current majors; no unnecessary dependencies found.                                                                           | Info     | Keep Renovate-style updates monthly.                                                  |
| 10  | **Single maintainer.** Bus-factor risk.                                                                                                                                         | Medium   | Boring stack, tests as specification, these docs.                                     |
