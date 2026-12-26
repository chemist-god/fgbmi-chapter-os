# Roadmap

Where the build stands against Brief-2, and the milestones to the first usable release. Each
milestone is a vertical slice (migration, API, UI, tests, docs) and ends at a review gate: lint,
typecheck and all tests green, docs updated, and a short "built / assumed / remaining" note added
to §6.

## 1. Status against Brief-2 modules

Baseline, 14 Dec 2026: 307 automated tests passing (13 shared, 294 API unit and integration). After M1: 390 (17 shared, 373 API). After M2: 405 (20 shared, 385 API). After M3: 441 (26 shared, 415 API). After M4: 587 (26 shared, 561 API; the role matrix grew with the new permissions).

| Brief-2 module                    | State       | Built                                                                                                                                                                                                                                                                                                                                               | Missing (milestone)                                                       |
| --------------------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 01 Authentication and access      | Mostly done | Login (phone/email), argon2id, rotating refresh, logout, invite and reset links, default-deny guard, RBAC, chapter scope, account disable on erase, per-IP and per-identifier login limits (M1)                                                                                                                                                     | Explicit account deactivate/reactivate screen                             |
| 02 Chapter configuration          | Done        | Tenant = chapter, provisioning, unit tree, timezone, currency, member-number prefix; Organisation → Country → Region levels; chapter settings page (M1)                                                                                                                                                                                             | Settings grow with the features that read them                            |
| 03 Membership management          | Done        | Register, edit, search, filter, profile, edit history, archive, export, erase, bulk import with preview and revert; Brief-2 statuses with transitions and history; address, professional category, photos (M1)                                                                                                                                      | Registration fields awaiting Q1                                           |
| 04 Membership cards               | Mostly done | Card records, opaque QR token, issue/lost/revoke with rotation, one issued card per member; replacement history, print log, cards page, printer CSV with signed photo links (M1)                                                                                                                                                                    | QR camera screen at the door; card layout stays with the printer          |
| 05 Subscriptions                  | Done        | Plans, idempotent dues generation, manual payments, derived status, void, waive, own dues; verification with Brief-2 labels and the "Pending verification" status; payments frozen to their obligation by trigger (M2)                                                                                                                              | Arrears and waiver rules await Q17; real plan amounts await Q2            |
| 06 Breakfast tickets and payments | Done        | Breakfast events on breakfast meetings, ticket types with price copied to tickets, one ticket per member and event, idempotent ticket payments with void and verify, refunds as voids, cancel and reinstate, sales close time, not-yet-paid list with tap-to-call, Breakfast pages (M3)                                                             | Visitors (Q23, DL-041)                                                    |
| 07 Attendance                     | Done        | Meeting types, schedule generator, door check-in, QR check-in API, batch sync, duplicate prevention, soft removal, trend chart, absentees, heatmaps                                                                                                                                                                                                 | QR camera screen (waits for printed cards); attendance report export (M2) |
| 08 Follow-ups                     | Done        | Follow-ups owned by a unit, assigned to role holders in its subtree, statuses with allowed transitions, outcome notes for the assignee and managers only, overdue, "my calls", suggestions from unpaid dues, unpaid tickets and absentees, Follow-ups page (M3)                                                                                     | Reminders/notifications (future)                                          |
| 09 Departments and teams          | Done        | Unit tree, sub-units, leads, role assignments with history, subtree permissions, units page with a sub-unit roster, generic Team Lead role, department membership report (M4)                                                                                                                                                                       | —                                                                         |
| 10 Tasks                          | Done        | Tasks owned by a unit with several assignees, priorities, due dates, statuses, append-only history of status changes and comments, views mine / my teams, overdue, departmental summary, Tasks page (M4)                                                                                                                                            | Reminders/notifications (future)                                          |
| 11 Finance                        | Mostly done | Categories (placeholders in the demo seed), income and expense entries with receipts, verification by someone else, void of unverified entries, correction as void plus linked replacement, append-only in the database, summaries by month and category beside recorded dues and ticket payments, Finance page (M5)                                | Finance dashboard and reports (M5)                                        |
| 12 Executive dashboard            | Done        | Executive, membership, finance and member dashboards, one call each, widgets by permission                                                                                                                                                                                                                                                          | Charts beyond attendance; performance check (M6)                          |
| 13 Announcements                  | Done        | Drafts, publish now or later, archive; audience all members or office holders; plain text; latest three on the member dashboard (Secretary only, Q24 default)                                                                                                                                                                                       | Notifications (not planned)                                               |
| 14 Reporting and export           | Done        | Report framework (permission, filters, PII columns, JSON/CSV/XLSX, audited) with 11 reports: membership register, status changes, subscription payments, outstanding dues, attendance (M2); breakfast attendees and ticket payments (M3); department membership (M4); tasks, recorded income, recorded expenses (M5); card print CSV; member export | Scheduled or emailed reports (not planned)                                |
| Cross-cutting                     | —           | Audit log (same transaction, immutable) with filtered page, idempotency, event bus, OpenAPI, CI, JSON logging with PII redaction, file storage (M1)                                                                                                                                                                                                 | RLS, Playwright E2E (M6); cloud storage driver (Q29)                      |

## 2. Milestones

```mermaid
flowchart LR
  M0[M0 Docs ✓] --> M1[M1 Foundation alignment]
  M1 --> M2[M2 Subscriptions & reports base]
  M1 --> M3[M3 Breakfast & follow-ups]
  M2 --> M3
  M1 --> M4[M4 Teams & tasks]
  M3 --> M5[M5 Finance, dashboards, reports, announcements]
  M4 --> M5
  M5 --> M6[M6 Hardening & pilot]
```

### M0 — Discovery and documentation (Brief-2 Phase 0) ✓

The nine documents in `docs/`, gap analysis (this file), decision log, open questions.

### M1 — Foundation alignment (Brief-2 Phases 1–2 gaps) ✓

**Needs:** nothing blocking. Defaults for Q14 and Q15 are safe and reversible.

Deliverables:

1. ✅ `tenants.level` + seed chain FGBMFI → Ghana → Greater Accra → Young Executives (DL-031).
2. ✅ `chapter_settings` with a small settings page (`settings.manage`, DL-066).
3. ✅ Member statuses per Brief-2 with transition rules, `POST /members/:id/status`, `membership_status_history`, and the existing `visitor` rows migrated (DL-035). Status removed from the plain edit form.
4. ✅ `residential_address`, `professional_category` columns, in the form and import mapping (DL-036).
5. ✅ `StorageService` (local disk / S3-compatible), `files` table, member photo upload with resize, signed URLs.
6. ✅ Card replacement (`replaces_card_id`), print log (`print_count`, `last_printed_at`), a Membership Cards page, photo link in the print export (DL-038).
7. ✅ Structured JSON logging with request IDs and PII redaction; per-identifier login limit.
8. ✅ Audit log page for `audit.read`, with area, date and actor filters.

Acceptance criteria:

- An invalid transition (e.g. `transferred → active`) returns `409` and changes nothing; every valid one writes one history row and one audit row in the same transaction.
- An archived member never appears in active counts, default lists or dues generation (test).
- A photo upload rejects non-images and files over 10 MB; stored images are ≤ 800 px with metadata removed; another chapter's file returns 404. (Limits raised from 5 MB / 512 px: phone cameras produce 3–8 MB and card printers want more than 512 px.)
- Replacing a card leaves at most one issued card (the replacement starts pending) and the old token fails at check-in.
- Log output for a login and a member update contains no phone, email, DOB, password or token (test).

### M2 — Subscriptions completion and report framework ✓

**Needs:** Q16, Q17, Q25 (defaults are usable; Q2 is needed before real dues are generated).

1. ✅ Payment verification columns, `subscription_payments.verify`, chapter setting `payments.require_verification`, "Pending verification" status and Brief-2 labels (DL-040).
2. ✅ Trigger also freezes `member_subscription_id` and `import_id`; `CHECK` constraints on amounts.
3. ✅ Report registry: each report declares its permission, filters and columns, and renders JSON, CSV or XLSX; every run is audited (DL-023).
4. ✅ First reports: membership register, membership status, subscription payments, outstanding payments, attendance.

Acceptance criteria:

- Brief-2 scenarios 3 and 4 (record payment; partial payment) pass, including verification on and off.
- Moving a payment to another obligation is refused by the database (test).
- A Finance Officer can't export the membership register with PII; an ordinary member can't run any report (tests).
- A 500-member XLSX export completes in under 5 s locally.

### M3 — Breakfast operations and follow-ups (Brief-2 Phase 3) ✓

**Needs:** Q10, Q18, Q19, Q23.

1. ✅ Breakfast events on breakfast meetings, ticket types, registrations (tickets), ticket payments with void and verify, the "not yet paid" list with tap-to-call (DL-042, DL-043).
2. ✅ Follow-ups: create, assign, statuses, outcomes, overdue view, "my calls", suggestions from unpaid dues, unpaid tickets and absentees (DL-047).
3. ✅ Breakfast attendee and breakfast payment reports.

Acceptance criteria:

- Brief-2 scenarios 5, 6 and 7 pass.
- A second registration for the same member and event returns `409`; a double-tapped payment creates one row.
- Ticket status never changes subscription status and vice versa (test).
- A follow-up's outcome note is hidden from a Membership Officer who is not the assignee (test).

### M4 — Departments, teams and tasks (Brief-2 Phase 4) ✓

**Needs:** Q21.

1. ✅ `team_lead` role (DL-063); department membership view and report.
2. ✅ Tasks with several assignees, priorities, deadlines, status history and comments; views: mine, my unit, my subtree; overdue; departmental summary (DL-048).

Acceptance criteria:

- Brief-2 scenarios 8 and 9 pass.
- Assigning a task to someone outside the unit's subtree returns `422`.
- A lead can't see tasks of a sibling department (test).

### M5 — Finance, executive oversight, reports, announcements (Brief-2 Phase 5) ✓

**Needs:** Q3, Q6, Q20, Q24, Q26.

1. ✅ Finance categories (placeholders seeded, editable), income and expense entries, attachments, verification, correction workflow (void + linked replacement), summaries by month and category (DL-044, DL-045, DL-046).
2. ✅ Executive, membership, finance and member dashboards from real queries only, each in one API call, widgets filtered by permission (DL-073).
3. ✅ Remaining reports: department membership, tasks, finance income, finance expense, breakfast (eleven in all).
4. ✅ Announcements, minimal (DL-049, DL-074), built on the Q24 default.

Acceptance criteria:

- Brief-2 scenarios 10, 11 and 13 pass.
- Verified entries can't be voided directly; a correction leaves the original visible as voided, linked to its replacement.
- No dashboard or report labels a figure "balance"; the finance dashboard shows the "recorded, not bank balance" note.
- Every dashboard number is traceable to a query covered by a test with known seed data.

### M6 — Hardening and pilot (Brief-2 Phase 6)

**Needs:** Q1, Q2, Q7, Q8, Q9, Q11, Q28 answered; real spreadsheets from the chapter.

1. ✅ RLS on members and money tables with a non-superuser DB role (DL-020, DL-075).
2. ✅ Playwright E2E at 360 px and desktop: login, register member, door check-in, record subscription payment, record ticket payment, import (DL-077; `pnpm e2e`).
3. ✅ Performance pass: dashboards < 2 s on throttled 3G with 500 members and 2 years of meetings; bundle check (DL-076: 32–60 ms server time, ≤ 6 KB per dashboard; first-load JS of the app pages 314 → about 145 kB).
4. Data migration of the chapter's real member and breakfast spreadsheets through the import tool; reconciliation with Finance.
5. Privacy notice and retention policy (Act 843): draft for review in [PRIVACY_AND_RETENTION.md](PRIVACY_AND_RETENTION.md), decisions pending (Q9, Q28, Q29). ✅ Backup restore drill: `scripts/restore-drill.mjs`, passed locally ([OPERATIONS.md](OPERATIONS.md)). Production deploy: awaits hosting (Q29).
6. User acceptance testing with each role; executive review; pilot.

## 3. Brief-2 §15 test scenarios

| #   | Scenario                                                  | Covered by                                                                        | Status                   |
| --- | --------------------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------ |
| 1   | Member registered without an account                      | `tenancy-and-permissions.e2e-spec.ts`, `membership.e2e-spec.ts`                   | ✓                        |
| 2   | Existing member invited to activate their account         | `auth.e2e-spec.ts` (single-use invitation link)                                   | ✓                        |
| 3   | Membership administrator records a subscription payment   | `membership.e2e-spec.ts` (recorded by Finance, per DL-065)                        | ✓ (M2 adds verification) |
| 4   | Member has a partial payment                              | `membership.e2e-spec.ts` (derives partial and paid)                               | ✓                        |
| 5   | Breakfast registration created                            | `breakfast.e2e-spec.ts`                                                           | ✓                        |
| 6   | Breakfast attendee has an outstanding balance             | `breakfast.e2e-spec.ts` (not-yet-paid list), `reports.e2e-spec.ts`                | ✓                        |
| 7   | Follow-up assigned to a membership team member            | `follow-ups.e2e-spec.ts`                                                          | ✓                        |
| 8   | Department leader creates a subordinate team              | `tenancy-and-permissions.e2e-spec.ts`, `policy.spec.ts`                           | ✓                        |
| 9   | Team lead assigns a task                                  | `tasks.e2e-spec.ts`                                                               | ✓                        |
| 10  | Finance administrator records an expense                  | `finance.e2e-spec.ts`                                                             | ✓                        |
| 11  | Unauthorised member tries to view financial records       | `finance.e2e-spec.ts`, `policy.spec.ts` (matrix), dues (`membership.e2e-spec.ts`) | ✓                        |
| 12  | User from one chapter accesses another chapter's records  | `tenancy-and-permissions.e2e-spec.ts` (404s across chapters)                      | ✓                        |
| 13  | Administrator corrects a recorded transaction             | `finance.e2e-spec.ts` (correction), payment void                                  | ✓                        |
| 14  | Attendance recorded twice for the same member and meeting | `attendance.e2e-spec.ts` (idempotent check-in)                                    | ✓                        |

## 4. Brief-2 §17 acceptance criteria → milestone

| #   | Criterion                                     | Met by                                                         |
| --- | --------------------------------------------- | -------------------------------------------------------------- |
| 1   | Authorised executives can log in              | Built                                                          |
| 2   | Centralised member database                   | Built                                                          |
| 3   | Members can be registered and updated         | Built                                                          |
| 4   | Members searchable and filterable             | Built                                                          |
| 5   | Cards prepared for physical production        | M1                                                             |
| 6   | Subscription obligations and payments tracked | Built; M2                                                      |
| 7   | Breakfast meetings and registrations managed  | Built (M3)                                                     |
| 8   | Breakfast outstanding payments identified     | Built (M3)                                                     |
| 9   | Attendance recorded and reported              | Built; report M2                                               |
| 10  | Follow-ups assigned and tracked               | Built (M3)                                                     |
| 11  | Departments and subordinate teams managed     | Built (M4)                                                     |
| 12  | Tasks delegated and monitored                 | Built (M4)                                                     |
| 13  | Finance records income and expenses manually  | Built (M5)                                                     |
| 14  | President and VP see executive summaries      | Built (M5)                                                     |
| 15  | Sensitive records protected by permissions    | Built; extended each milestone                                 |
| 16  | Works on mobile and desktop                   | Built; browser tests at 360 px and desktop (M6)                |
| 17  | Critical workflows have automated tests       | Built: API integration tests per milestone; browser flows (M6) |

## 5. Out of scope until promoted

Brief-2 §6 Future Modules A–J and §19: location attendance, visitors (unless Q23 says otherwise),
birthdays, AI flyer studio, business directory, mentorship, media centre, testimonies, giving and
payment gateways, national administration UI. Seams are listed in
[ARCHITECTURE.md §7](ARCHITECTURE.md#7-extension-seams-for-future-modules).

## 6. Milestone notes

Each completed milestone adds: what was implemented, what remains, known limitations, tests run,
required configuration (Brief-2 §16 Rule 7).

### Foundation, Membership, Attendance (built under Brief-1, 30 Nov 2026)

- **Implemented:** see §1 "Built".
- **Differences from Brief-1 plan:** no RLS yet (DL-020); one invitation endpoint for invites and resets; import revert hard-deletes only untouched rows, so a corrected file can be re-imported; QR check-in API without a camera screen; analytics exclude today's meeting.
- **Limitations:** visitor series in the attendance trend is always 0; seeded subscription plan amount (GH₵240/year) is a demo placeholder.
- **Tests:** 307 passing (re-run 14 Dec 2026).
- **Configuration:** `DATABASE_URL`, `JWT_SECRET` (≥ 32 chars), `COOKIE_SECURE`, `WEB_ORIGIN`; see README.

### M1 — Foundation alignment (14 Dec 2026)

- **Implemented:** organisation hierarchy and chapter settings (DL-031, DL-066); member status workflow with history, address and professional category (DL-035, DL-036); local file storage and member photos (DL-067); card replacement, print log, cards page and printer export with signed photo links (DL-038); JSON logging with PII redaction and a per-identifier login limit (DL-068); audit log page with filters. All eight deliverables and the five acceptance criteria are covered by tests.
- **Changed from plan:** photo limits are 10 MB / 800 px, not 5 MB / 512 px; `payments.require_verification` moves to M2 with the feature it switches; the planned partial unique index on attendance was dropped, because the full unique constraint is what lets a re-check-in restore a removed record.
- **Fixed along the way:** member edit history did not redact `residentialAddress` for users without `members.read_pii`; import revert now refuses members who have a photo.
- **Remains / limitations:** no cloud storage driver until Q29 (hosting, data residency) is answered, so `STORAGE_DIR` must be backed up with the database; the per-identifier limit lets someone who knows a phone number lock that login for 15 minutes; HEIC photos from iPhones are refused (upload JPEG); audit entries for other chapters' users show "Unknown user"; UI not yet checked by hand in a browser.
- **Tests:** 390 passing (17 shared, 373 API unit and integration); typecheck, lint, format check, web production build and migration drift check clean.
- **Configuration added:** `STORAGE_DRIVER` (`local`), `STORAGE_DIR`, `FILE_LINK_SECRET` (optional), `LOG_FORMAT`, `LOGIN_IDENTIFIER_LIMIT`. Five migrations, applied with `pnpm db:deploy`; `pnpm db:seed` adds the FGBMFI › Ghana › Greater Accra chain and links an existing demo chapter.

### M2 — Subscriptions completion and report framework (15 Dec 2026)

- **Implemented:** payment verification with the `payments.require_verification` setting, the `pending_verification` status and Brief-2 labels (DL-040); payment trigger now freezes the obligation, import, idempotency key and creation time, and verification can be set only once; amount CHECKs; report framework and five reports with a Reports page (DL-023).
- **Decisions taken on defaults:** nobody verifies a payment they recorded (assumption 8, Q16); reports reuse their data's permission instead of new `reports.*` keys; personal-data columns are dropped, not blanked, for people without `members.read_pii`; on-screen previews are audited like downloads.
- **Acceptance:** scenarios 3 and 4 (record and partial payment) pass with verification on and off; moving a payment to another obligation is refused by the database; a Finance Officer gets the register without personal data in every format; an ordinary member can run no report; a 500-member XLSX export finishes well under 5 s (tests).
- **Limitations:** a payment recorded at the same moment as the setting is switched may keep the old rule's status until its next change; reports cap at 20,000 rows (narrow the filters); XLSX is built in memory.
- **Tests:** 405 passing (20 shared, 385 API); typecheck, lint, format, web build and migration drift clean.
- **Configuration:** none new. Run `pnpm db:deploy` (one migration) and `pnpm db:sync-roles` (adds `subscription_payments.verify` to the Finance Lead).

### M3 — Breakfast operations and follow-ups (15 Dec 2026)

- **Implemented:** breakfast events, ticket types, tickets and append-only ticket payments with verification, void, refund-as-void, cancel and reinstate, and the not-yet-paid list (DL-042, DL-043, DL-069); follow-ups with unit ownership, assignment, transitions, restricted outcome notes, overdue, "my calls" and suggestions (DL-047, DL-070); breakfast attendee and breakfast payment reports; Breakfast and Follow-ups pages.
- **Decisions taken on defaults:** one "Standard" ticket type per event, price set by Finance (Q10, Q18); members only (Q19, Q23); registration by the Finance Lead (`breakfast.manage`); refunds are voids, not a status; outcome notes never go into the audit log; erasing a member clears follow-up details and notes; an assignee may close a follow-up straight from "assigned".
- **Acceptance:** scenarios 5, 6 and 7 pass; a second registration is `409 ALREADY_REGISTERED`, also when two arrive at once; a double-tapped payment creates one row; ticket and dues statuses move independently (test); a Membership Officer who is not the assignee cannot see the follow-up or its note, and readers such as the President see it without the note (test).
- **Limitations:** no visitor tickets; no reminders or notifications for follow-ups yet (events `follow_up.assigned` / `follow_up.closed` are emitted for a later module); the `team_lead` role that also gets `follow_ups.manage` arrives with M4; suggestions list at most 100 per source; UI not yet checked by hand in a browser.
- **Tests:** 441 passing (26 shared, 415 API); all suites, typecheck, lint, format, web build and migration drift clean.
- **Configuration:** none new. Run `pnpm db:deploy` (three migrations) and `pnpm db:sync-roles` (breakfast, ticket payment and follow-up permissions).

### M4 — Departments, teams and tasks (16 Dec 2026)

- **Implemented:** generic Team Lead role (DL-063); sub-unit roster on the units page and `GET /units/:id/assignments?subtree=true`; department membership report; tasks with several assignees, priorities, optional due dates, statuses, append-only history of status changes and comments, views (mine, one unit, my teams), overdue and a departmental summary (DL-048, DL-071); Tasks page.
- **Decisions taken on defaults (Q21):** department heads create sub-units in their subtree freely (already built, audited); assignees start work and send it for review, leads review, complete or cancel; assignees need a role in the subtree whose permissions include task work (every system role has it); the Publicity Lead also gets `tasks.manage`; a Finance Lead cannot appoint a Team Lead, because that role carries follow-up rights the Finance Lead lacks (the no-escalation rule): the Presidency appoints one, or Q21 decides whether team leads outside Membership should get follow-up rights.
- **Acceptance:** scenarios 8 and 9 pass; assigning outside the subtree is `422 ASSIGNEE_OUTSIDE_UNIT`; a lead cannot see a sibling department's tasks, and a team lead cannot see the rest of their department's (tests).
- **Limitations:** no task reminders or notifications yet (events `task.assigned` / `task.completed` are emitted); comments cannot be edited (history is append-only by design); UI not yet checked by hand in a browser.
- **Tests:** 587 passing (26 shared, 561 API, including the per-role permission matrix); typecheck, lint, format, web build and migration drift clean.
- **Configuration:** none new. Run `pnpm db:deploy` (one migration) and `pnpm db:sync-roles` (Team Lead role and task permissions).

### M5 — Finance, executive oversight, reports, announcements (16 Dec 2026)

- **Implemented:** manual ledger with categories, receipts, verification by someone else, void and correction, append-only in the database, summaries by month and category (DL-044 to DL-046, DL-072); executive, membership, finance and member dashboards, one call each, widgets by permission (DL-073); tasks, recorded income and recorded expense reports, eleven reports in all; announcements with drafts, scheduled publishing and archiving (DL-049, DL-074); Finance and Announcements pages, tabbed overview.
- **Decisions taken on defaults:** finance visible to the Presidency and Finance only, the Secretary sees none (Q6, DL-064); the Finance Lead verifies, never their own entry (Q26); announcements included and written by the Secretary only (Q24). Finance categories in the demo seed are placeholders until Q3 or Q20 gives the chapter's own list. All reversible; listed in the open questions.
- **Acceptance:** scenarios 10, 11 and 13 pass; a verified entry can only be corrected, leaving the original visible as voided and linked to its replacement; no dashboard or report field is named "balance" and every ledger figure carries the "recorded, not bank balance" note (test); every dashboard number is checked against known data (test); a lead's task report holds only their subtree (test).
- **Limitations:** no bank connection or reconciliation import (by design, Brief-2); no budget figures; announcements send no notifications; dashboard charts limited to attendance; the 2-second dashboard target is still to be measured in M6; UI not yet checked by hand in a browser.
- **Tests:** 701 passing (26 shared, 675 API, including the per-role permission matrix); typecheck, lint, format, web build and migration drift clean.
- **Configuration:** none new. Run `pnpm db:deploy` (two migrations: finance ledger, announcements) and `pnpm db:sync-roles` (finance, dashboard and announcement permissions).

### M6 — Hardening (in progress, 17 Dec 2026)

- **Done:** row-level security on members and money tables (DL-075); load test and smaller web bundle (DL-076); Playwright flows at 360 px and desktop, in CI (DL-077), which found and fixed the Add member form refusing empty optional fields; restore drill script, passed locally; operations runbook; privacy and retention draft; erasure now redacts audit entries and import rows, and a daily job purges old sessions, failed logins and import rows; login limit raised to 30 per IP (DL-078).
- **Blocked on the chapter:** real member and breakfast spreadsheets (item 4); retention periods, privacy contact, Data Protection Commission registration and confirming the DL-078 retention defaults (Q9, Q28; [PRIVACY_AND_RETENTION.md](PRIVACY_AND_RETENTION.md)); hosting provider and country (Q29), which production deploy waits for; user acceptance testing with each role (item 6).
- **Tests:** 714 passing (27 shared, 687 API) plus 12 browser tests; typecheck, lint, format, web build and migration drift clean.
- **Configuration:** run `pnpm db:deploy` (row-level security migration; creates role `chapter_app`, see [OPERATIONS.md](OPERATIONS.md)). Second migration: privacy retention (audit redaction). New commands: `pnpm e2e`, `pnpm restore-drill`, `pnpm --filter @chapter-os/api db:purge`. New optional settings: `LOGIN_RATE_LIMIT` (default 30), `RETENTION_JOB=off`.
