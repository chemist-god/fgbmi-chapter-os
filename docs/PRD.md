# Product Requirements — FGBMFI Young Executives Chapter OS

|                |                                                                                                    |
| -------------- | -------------------------------------------------------------------------------------------------- |
| **Product**    | Chapter OS: the digital operating system for the FGBMFI Young Executives Chapter, Accra            |
| **Version**    | 0.2 (aligned to Master Project Prompt v0.1, "Brief-2")                                             |
| **Date**       | 14 Dec 2026                                                                                        |
| **Status**     | Foundation, Membership and Attendance built; remaining modules planned in [ROADMAP.md](ROADMAP.md) |
| **Supersedes** | PRD for Brief-1 (30 Nov 2026), kept in git history at commit `707848d`                             |

Related documents: [ARCHITECTURE](ARCHITECTURE.md) · [DOMAIN_MODEL](DOMAIN_MODEL.md) ·
[DATABASE_SCHEMA](DATABASE_SCHEMA.md) · [API_SPECIFICATION](API_SPECIFICATION.md) · [RBAC](RBAC.md) ·
[ROADMAP](ROADMAP.md) · [ASSUMPTIONS_AND_OPEN_QUESTIONS](ASSUMPTIONS_AND_OPEN_QUESTIONS.md) ·
[DECISION_LOG](DECISION_LOG.md)

---

## 1. The operational problems

The chapter runs on paper, spreadsheets and WhatsApp. That causes specific, recurring problems:

| #   | Problem today                                                                                                | Who feels it                    | What the product does about it                                                         |
| --- | ------------------------------------------------------------------------------------------------------------ | ------------------------------- | -------------------------------------------------------------------------------------- |
| P1  | Member details are scattered across spreadsheets and phones, with duplicates and inconsistent phone formats. | Membership team                 | One register, imported from the existing sheets with duplicate detection.              |
| P2  | No one can say quickly who has paid their subscription, who has paid part, and who owes.                     | Finance, Membership, Presidency | Obligations per member and period; status derived from recorded payments.              |
| P3  | Before each breakfast meeting, the team can't easily see who has paid for a ticket and whom to chase.        | Finance, Membership             | Breakfast registrations, ticket payments and a "not yet paid" list with phone numbers. |
| P4  | Attendance is ticked on paper, so trends and absentees are invisible.                                        | Membership, Presidency          | Fast door check-in on a phone; attendance graph; absentee list.                        |
| P5  | Follow-up calls are agreed verbally or on WhatsApp and get lost.                                             | Membership team                 | Assigned follow-ups with due dates, outcomes and an overdue view.                      |
| P6  | Department leads delegate work in chats; nobody sees what is open or late.                                   | Department leads, Presidency    | Units, sub-teams and tasks with assignees, deadlines and status.                       |
| P7  | Finance figures reach the executives late and in varying formats.                                            | Presidency, Finance             | Manually recorded income and expenses with consistent summaries.                       |
| P8  | The President and VP have no single, current view of the chapter.                                            | Presidency                      | An executive dashboard built from the real records.                                    |
| P9  | Physical membership cards are planned, but there is no record of who has one, its number or replacements.    | Membership, design team         | Card records with print-ready data and replacement history.                            |
| P10 | Sensitive personal and financial data is shared more widely than needed.                                     | Everyone                        | Role-based access, field-level privacy, audit log.                                     |

## 2. Vision, mission and principles

**Vision.** An integrated, role-based chapter operating system that centralises membership
administration, subscription tracking, financial record visibility, departmental coordination,
meeting operations and leadership reporting.

**Mission.** Improve how FGBMFI chapters manage their people, resources, responsibilities and
activities through reliable digital infrastructure.

**Principles** (Brief-2 §2.3), and what each means in practice:

1. **Operational simplicity.** Each screen maps to a job someone does today.
2. **Accurate records over decorative dashboards.** Every number comes from stored records; no hardcoded or sample figures outside the demo seed.
3. **Role-based access and accountability.** Every action is permission-checked and sensitive ones audited.
4. **Modular architecture.** One module per domain; modules don't share tables.
5. **Mobile-first.** Designed for a 360 px phone first.
6. **Privacy and security by design.** Least privilege; PII never logged.
7. **Extensible.** Chapter-scoped data from day one; hierarchy above chapters modelled.
8. **Automation only where it removes real work.** Suggestions, never silent automatic decisions about people or money.
9. **Human oversight** of sensitive financial and membership decisions: verification, reasons, audit.
10. **No AI** in the foundational release.

## 3. Users

| User                         | Main jobs in the product                                                     | Device        |
| ---------------------------- | ---------------------------------------------------------------------------- | ------------- |
| President, Vice President    | Oversee the chapter; read summaries; appoint leads and assign roles.         | Phone, laptop |
| Membership Lead and officers | Register and update members; door check-in; follow-up calls; cards.          | Phone         |
| Finance Lead and officers    | Record dues and ticket payments; record income and expenses; verify; report. | Laptop, phone |
| Secretary / Communications   | Meetings and schedule; announcements.                                        | Phone, laptop |
| Department and team leads    | Create sub-teams, assign people and tasks, track progress.                   | Phone         |
| General member               | See own profile, dues status, card status, attendance and announcements.     | Phone         |
| Platform administrator       | Create chapters and platform settings; no chapter data access.               | Laptop        |

Roles and permissions: [RBAC.md](RBAC.md).

## 4. Scope

### 4.1 First release

The four principal domains of Brief-2 §3 (membership; finance and subscriptions; departments and
teams; executive oversight), on a foundation of authentication, RBAC, chapter configuration,
member profiles, audit logging, dashboards and basic announcements.

### 4.2 Not in the first release

- Bank connections or payment processing. The system records; it never moves money. **Confirmed.**
- Claiming to know the bank balance. **Confirmed.**
- Sending SMS, email or push notifications. Links are shared on WhatsApp by hand.
- Replacing WhatsApp. Announcements complement it.
- Location, geofence, biometric or Bluetooth attendance (seams only).
- Visitors and first-timers (pending Q23), and all of Brief-2 §6 Future Modules A–J.
- Generating the official card design or branding.

## 5. Module requirements

Each module lists the requirements from Brief-2 with their status, plus acceptance criteria.
**Built** = implemented and tested. Milestones (M1–M6) are defined in [ROADMAP.md](ROADMAP.md).

### Module 01 — Authentication and access

| Requirement                                                               | Status                                        |
| ------------------------------------------------------------------------- | --------------------------------------------- |
| Login with phone or email + password; logout                              | Built                                         |
| Password hashing (argon2id); session management (rotating refresh tokens) | Built                                         |
| Password reset (authorised user issues a single-use link)                 | Built                                         |
| Protected routes, default deny, role-based and chapter-scoped access      | Built                                         |
| Member record and login are distinct; invite a member to activate later   | Built                                         |
| Account deactivation (on erase) / explicit deactivate-reactivate action   | Partial (M1)                                  |
| Authentication audit log (logins, failed logins, invitations)             | Partial (M1: failed-login and session events) |

Acceptance: a member registered without a login can be invited, set a password from the link
once, and log in; reused links and refresh tokens are refused; a chapter A user gets 404 on every
chapter B record.

### Module 02 — Chapter configuration

| Requirement                                                      | Status                        |
| ---------------------------------------------------------------- | ----------------------------- |
| Chapter as tenant; every operational record chapter-scoped       | Built                         |
| One configured Young Executives chapter                          | Built (seed and provisioning) |
| Organisation → Country → Region → Chapter hierarchy in the model | M1 (DL-031)                   |
| Department → Team → Member structure                             | Built (unit tree)             |
| Chapter settings (e.g. payment verification, absentee threshold) | M1                            |

### Module 03 — Membership management

| Requirement                                                                                                          | Status                                              |
| -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Profile fields: number, names, photo, DOB, gender, phone, email, occupation, employer, join date, status, chapter    | Built (photo upload M1)                             |
| Residential address, professional category                                                                           | M1                                                  |
| Additional official fields without migrations (`custom_fields`)                                                      | Built; final list awaits Q1                         |
| Register, edit, search, filter, view                                                                                 | Built                                               |
| Statuses Pending, Active, Inactive, Suspended, Transferred, Archived, with controlled transitions and status history | M1 (DL-035)                                         |
| Edit history                                                                                                         | Built                                               |
| View subscription, breakfast payment and attendance history on the profile                                           | Subscriptions and attendance built; breakfast M3    |
| No permanent deletion in ordinary operations                                                                         | Built (archive; erase anonymises)                   |
| Import existing spreadsheets with preview, duplicates and undo                                                       | Built                                               |
| Directory with role-appropriate visibility                                                                           | Built for staff; member-facing directory awaits Q27 |
| Export authorised reports                                                                                            | M2                                                  |

Acceptance: see [ROADMAP.md M1](ROADMAP.md#m1--foundation-alignment-brief-2-phases-12-gaps) and
[DOMAIN_MODEL.md §3.2](DOMAIN_MODEL.md#32-member).

### Module 04 — Membership cards

| Requirement                                                  | Status                   |
| ------------------------------------------------------------ | ------------------------ |
| Unique member number, card serial number, status, issue date | Built                    |
| Member name, photo, chapter in print-ready data              | Built (photo link M1)    |
| Generation, issuance tracking, deactivation (lost / revoked) | Built                    |
| Replacement history, reprint tracking                        | M1 (DL-038)              |
| Configurable layout; no invented branding                    | Built (data export only) |

### Module 05 — Subscriptions

| Requirement                                                              | Status                                         |
| ------------------------------------------------------------------------ | ---------------------------------------------- |
| Configurable types (plans), periods and amounts — nothing hardcoded      | Built (seeded plan is a placeholder; Q2)       |
| Manual payments linked to members and obligations; dates; history        | Built                                          |
| Outstanding balances; paid/unpaid lists filtered by period and plan      | Built (exports M2)                             |
| Statuses Paid, Partially paid, Outstanding, Waived, Pending verification | Built except Pending verification (M2, DL-040) |
| Only authorised finance (or membership, per Q25) users record or verify  | Built for recording; verification M2           |

### Module 06 — Breakfast tickets and payments (M3)

Breakfast event per breakfast meeting; ticket categories and prices; registrations linked to
members; manual payments including partial; outstanding list; attendee list; paid and unpaid
reports; follow-up suggestions. Ticket status is separate from subscription status. Non-member
attendees are reserved (Q23).

Acceptance: Brief-2 scenarios 5 and 6; see [ROADMAP.md M3](ROADMAP.md#m3--breakfast-operations-and-follow-ups-brief-2-phase-3).

### Module 07 — Attendance (foundational)

| Requirement                                                                     | Status                        |
| ------------------------------------------------------------------------------- | ----------------------------- |
| Meeting categories: Monday, monthly Saturday breakfast, special events          | Built                         |
| Record attendance against a member and a meeting, with date and method          | Built                         |
| Authorised manual entry; QR check-in API                                        | Built                         |
| No duplicates per member and meeting                                            | Built                         |
| Corrections traceable                                                           | Built (soft removal, audited) |
| History, reports, trend chart on the membership dashboard, executive statistics | Built (export M2)             |
| No GPS, geofencing, facial recognition or Bluetooth; design ready for them      | Built (seams only)            |

### Module 08 — Follow-ups (M3)

Dedicated follow-up records (not a profile note): assignee, member, reason, due date, outcome,
statuses Pending, Assigned, In progress, Completed, Unsuccessful, Rescheduled; pending, completed
and overdue views; history; restricted notes. See DL-047.

### Module 09 — Departments and teams

| Requirement                                                   | Status                                 |
| ------------------------------------------------------------- | -------------------------------------- |
| Create departments and sub-units at any depth; names are data | Built                                  |
| Assign heads and team leaders; add, remove, reassign members  | Built                                  |
| Access controlled by department (subtree)                     | Built                                  |
| Team history                                                  | Built (assignments end, never deleted) |
| Responsibilities per unit                                     | M4 (unit description)                  |
| Generic team-lead role                                        | M4 (DL-063)                            |

### Module 10 — Tasks (M4)

Tasks with one or more assignees, description, deadline, priority, progress, comments, completion
history; statuses To do, In progress, Under review, Completed, Cancelled; overdue view;
departmental summaries; leads see their teams' work. See DL-048.

### Module 11 — Finance (M5)

Manual income and expense records with category, amount, date, description, reference, optional
member or meeting link, recorder, verification status; history and filters; summaries and exports;
dashboard of recorded income, recorded expenses, net recorded, by category, outstanding payments,
breakfast and subscription summaries. Controls: restricted permissions, audit, append-only,
correction workflow, no silent changes to verified records. Recorded figures are always labelled
as recorded, never as the bank balance. See DL-044 to DL-046.

### Module 12 — Executive dashboard (built M5)

Widgets from Brief-2 §5 Module 12 — membership, subscriptions, attendance, breakfast, finance,
departments, follow-ups — each from real queries, each shown only to roles allowed to see the
underlying data. Empty, loading and error states for every widget.

### Module 13 — Announcements (built M5 on the Q24 default)

Create, edit, publish (now or scheduled), archive; chapter-scoped; publishing restricted to the
Secretary role; published announcements visible to members. Complements WhatsApp. See DL-049.

### Module 14 — Reporting and export (built; eleven reports by M5)

The eleven reports of Brief-2 Module 14, filters by date range, member, department, meeting,
payment category and payment status; JSON, CSV and XLSX; every report enforces its permission and
every export is audited. See [API_SPECIFICATION.md §3](API_SPECIFICATION.md#3-planned-endpoints).

## 6. Non-functional requirements

| Area          | Requirement                                                                                                                                                                                   |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Security      | Server-side checks on every request; chapter isolation; input validation; rate limiting; helmet; CORS to the web origin; secure file upload; no hardcoded secrets; dependency audit in CI.    |
| Privacy       | Least privilege; field-level visibility; no PII in logs; export and erase on request; privacy notice and retention policy before go-live (Ghana Data Protection Act, 2012, Act 843; Q9, Q28). |
| Integrity     | Append-only money records; derived statuses; DB constraints for uniqueness and non-negative amounts; audit in the same transaction.                                                           |
| Performance   | Member search < 300 ms; dashboards < 2 s on a slow mobile connection, for 500 members and 2 years of meetings.                                                                                |
| Mobile        | Works at 360 px; responsive tables; 44 px touch targets; readable charts; resized images.                                                                                                     |
| Accessibility | WCAG 2.1 AA contrast, labelled controls, keyboard navigation.                                                                                                                                 |
| Reliability   | Versioned migrations; daily backups, ≥ 7-day retention, restore drill before go-live; health endpoint.                                                                                        |
| Quality       | Unit, integration, API, authorization, constraint and business-rule tests; E2E and mobile tests by M6; lint, typecheck, tests and build in CI.                                                |
| Documentation | These documents, kept current; decision log updated with every change of direction.                                                                                                           |

## 7. Success measures for the pilot

- All active members are in the register, with no known duplicates, and the old spreadsheet is retired.
- Every Monday and breakfast meeting in the pilot month has attendance recorded in the app.
- Finance can produce the month's paid/unpaid dues list and breakfast "not yet paid" list from the app alone.
- The President opens the executive dashboard instead of asking for figures.
- No permission or chapter-isolation defect found in user acceptance testing.
