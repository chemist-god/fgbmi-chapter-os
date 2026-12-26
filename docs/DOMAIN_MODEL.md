# Domain Model

The business concepts Chapter OS represents, the rules that must always hold, and the life cycle
of each record. Tables and columns are in [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md).

## 1. Language

Use these words in code, UI and conversation. One concept, one word.

| Term                  | Meaning                                                                                  | Not to be confused with                                      |
| --------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| **Chapter**           | A local FGBMFI fellowship. The tenant: every operational record belongs to exactly one.  | Organisation, Country, Region: levels above a chapter.       |
| **Member**            | A person on the chapter's register. May have no login.                                   | **User**: a login identity. A member _may_ be linked to one. |
| **Unit**              | A node of the chapter's structure: the chapter root, a department, or a sub-unit (team). | —                                                            |
| **Assignment**        | A member holding a role on a unit for a period. The basis of every permission.           | Team membership: an assignment with a non-lead role.         |
| **Obligation**        | Something a member owes: a subscription for a period, or a breakfast ticket.             | Payment.                                                     |
| **Payment**           | Money recorded as received against one obligation. Append-only; voided, never edited.    | Finance entry.                                               |
| **Finance entry**     | A manual ledger line (income or expense) projecting the chapter's real records.          | Payment; bank balance (never claimed).                       |
| **Meeting**           | A dated gathering: Monday meeting, breakfast meeting, special event.                     | Breakfast event: the ticketing side of a breakfast meeting.  |
| **Attendance record** | One member present at one meeting.                                                       | —                                                            |
| **Follow-up**         | A call or contact assigned to a person, about a member, with a reason and an outcome.    | Task.                                                        |
| **Task**              | A piece of departmental work assigned to one or more people in a unit.                   | Follow-up.                                                   |
| **Card**              | A physical membership card record: number, opaque QR token, status, print history.       | Member number: belongs to the member, not the card.          |

## 2. Bounded contexts

```mermaid
flowchart TB
  subgraph Identity["Identity & Access"]
    U[User] --- S[Session]
    INV[Invitation]
  end
  subgraph Org["Organisation"]
    T[Tenant / Chapter] --- OU[Unit tree]
    OU --- A[Assignment] --- R[Role → Permissions]
  end
  subgraph Membership
    M[Member] --- MSH[Status history]
    M --- C[Card]
    IMP[Import]
  end
  subgraph Dues["Subscriptions"]
    P[Plan] --- O[Obligation] --- SP[Payment]
  end
  subgraph Meetings["Meetings & Attendance"]
    MT[Meeting] --- AR[Attendance record]
  end
  subgraph Breakfast
    BE[Breakfast event] --- TT[Ticket type]
    BE --- BT[Ticket] --- TP[Ticket payment]
  end
  subgraph Ops["Operations"]
    FU[Follow-up]
    TK[Task] --- TA[Assignees]
  end
  subgraph Finance
    FC[Category] --- FE[Finance entry]
  end
  subgraph Comms["Communications"]
    AN[Announcement]
  end
  Governance[[Audit log · Settings · Reports]]

  U -. "linked to" .- M
  A -. "held by" .- M
  O -. "owed by" .- M
  AR -. "references" .- M
  BE -. "1:1" .- MT
  BT -. "for" .- M
  FU -. "about" .- M
  TK -. "owned by" .- OU
```

Dotted lines are references by ID across contexts. A context reads another's data only through
that context's service (DL-010). Finance never reads member tables directly; it stores a member
ID and asks the members service for display fields.

## 3. Aggregates, invariants and life cycles

Invariants marked **DB** are enforced by a database constraint or trigger as well as in code.
Every one has, or will have, a test (Brief-2 §10).

### 3.1 Chapter and units

- A chapter is a `tenants` row with `level = chapter`. Only chapters own members and operational records. (DL-031)
- Units form one tree per chapter with exactly one root (`type = chapter`). **DB** `(tenant_id, path)` unique.
- A role held on a unit applies to that unit's subtree only, never upward or sideways.
- A lead can create, rename or move units only inside their own subtree, and assign only roles whose permissions they hold.
- Ending an assignment (setting `end_date`) removes access on the next request. Assignments are never deleted, so team history is kept.

### 3.2 Member

Invariants:

- A member belongs to exactly one chapter. **DB** FK.
- `member_number` is unique within the chapter. **DB**
- A phone number belongs to at most one non-erased member in a chapter (duplicate check in code).
- A member is linked to at most one user per chapter. **DB**
- Members are never hard-deleted by ordinary operations. Archive is a status; erase anonymises PII and keeps attendance and payment rows.
- An archived member never counts as active in lists, statistics or dues generation.
- Status changes only through the status transition below, and each writes a status-history row.

Status life cycle (DL-035; awaiting Q14, Q15):

```mermaid
stateDiagram-v2
  [*] --> pending: registered (awaiting approval)
  [*] --> active: registered by Membership
  pending --> active: approve
  pending --> archived: reject / withdrawn
  active --> inactive
  active --> suspended
  active --> transferred
  active --> archived
  inactive --> active
  inactive --> archived
  suspended --> active: reinstate
  suspended --> archived
  transferred --> archived
  archived --> active: reinstate (reason required)
```

Every transition requires a reason (free text) and an effective date (defaults to today).

### 3.3 Membership card

- A member has at most one `issued` card at a time. **DB** partial unique index.
- The QR encodes only an opaque random token (128-bit). It contains no personal data. **DB** unique.
- Marking a card `lost` or `revoked` invalidates its token immediately. A replacement is a new card with `replaces_card_id` set. (DL-038)
- Reprinting the same card increments `print_count`; it does not create a new card.

```mermaid
stateDiagram-v2
  [*] --> pending: card prepared
  pending --> issued: handed to member
  pending --> revoked: cancelled
  issued --> lost
  issued --> revoked: deactivated
  lost --> [*]
  revoked --> [*]
```

### 3.4 Subscription obligation and payment

- An obligation is unique per (member, plan, period start). Generating dues twice creates nothing new. **DB**
- Amounts are non-negative integers in minor units. **DB** check (M2)
- Payments are append-only; correction = void (reason required) + new payment. **DB** trigger.
- A payment references exactly one obligation and is counted once: the cached `amount_paid_minor` is recomputed from non-void payments in the same transaction as each payment or void.
- Status is derived, never typed in, except `waived` (reason required):

| Condition (with `require_verification` off) | Status    | Label          |
| ------------------------------------------- | --------- | -------------- |
| waived                                      | `waived`  | Waived         |
| counted paid ≥ due                          | `paid`    | Paid           |
| 0 < counted paid < due                      | `partial` | Partially paid |
| counted paid = 0                            | `unpaid`  | Outstanding    |

With `payments.require_verification` on, only verified payments count, and an obligation whose
status would improve if its unverified payments counted shows **Pending verification**. (DL-040)

Subscription status and breakfast ticket status are separate concepts and never derived from each
other (Brief-2 Module 06).

### 3.5 Meeting and attendance

- A chapter has at most one meeting per (type, date). **DB**
- A member has at most one attendance record per meeting. **DB** Recording twice, or replaying an idempotency key, returns the existing record.
- Attendance always references an existing meeting and member. **DB**
- Removing a mistaken check-in is a soft delete, audited; re-checking in restores it.
- Analytics exclude meetings dated today or later by default, so a meeting in progress doesn't look like a drop.

### 3.6 Breakfast event, ticket and ticket payment (M3)

- One breakfast event per breakfast meeting. **DB**
- An event has one or more ticket types (name, price). A ticket copies its type's price into `amount_due_minor` when created. (DL-043)
- One ticket per attendee per event. **DB**
- Ticket payments follow the payment rules in §3.4, including verification. Ticket status: `unpaid`, `partial`, `paid`, `pending_verification`, `cancelled`. A refund is a voided payment with the refund as its reason; a ticket can be cancelled only with no live payments, and registering again reinstates it. (DL-069)
- A ticket's type belongs to the ticket's own event. **DB**
- No new tickets after the event's sales close time or for a cancelled meeting.
- **Not yet paid** = tickets in `unpaid` or `partial`. This list drives breakfast follow-ups.

### 3.7 Follow-up (M3)

- A follow-up concerns one member (v1), belongs to a unit, and is assigned to a member holding a follow-up role in that unit's subtree. (DL-070)
- It may reference the record that caused it (`related_id`: the dues obligation or ticket; the reason says which). **DB** (only those reasons)
- One open follow-up per member and matter.
- Outcome notes are visible only to the assignee and managers of the unit, and are not written to the audit log.
- Assignee present exactly when not `pending`; `completed_at` set exactly when completed or unsuccessful. **DB**

```mermaid
stateDiagram-v2
  [*] --> pending: created, no assignee
  [*] --> assigned: created with assignee
  pending --> assigned
  assigned --> in_progress
  assigned --> completed: outcome recorded
  assigned --> unsuccessful: outcome recorded
  in_progress --> completed: outcome recorded
  in_progress --> unsuccessful: outcome recorded
  in_progress --> rescheduled: new due date
  assigned --> rescheduled
  rescheduled --> in_progress
  rescheduled --> completed
  rescheduled --> unsuccessful
  unsuccessful --> rescheduled
```

"Overdue" is derived: due date before today and status not `completed` or `unsuccessful`.

### 3.8 Task (M4)

- A task belongs to one unit. Every assignee must hold an active assignment in that unit's subtree, with a role that includes task work, when assigned. (DL-071)
- Assignees move a task to in progress and under review; leads of the unit also send it back, complete or cancel it.
- Status changes and comments are appended to `task_updates`; a completed task keeps that history.
- Statuses: `todo` → `in_progress` → `under_review` → `completed`; `cancelled` from any open state; `under_review` may return to `in_progress`.

### 3.9 Finance entry (M5)

- Every entry has a chapter, a category (whose direction matches the entry's), a positive amount, a date and the recording user.
- Append-only. **DB** trigger. A correction voids the original and creates a linked replacement in one transaction with a reason. (DL-045)
- Verified entries can be changed only through the correction workflow. A user cannot verify an entry they recorded (Q26).
- Summaries are computed from non-void entries; there is no stored balance field.

### 3.10 Announcement (M5)

- Belongs to one chapter. `draft` → `published` (now or at `publish_at`) → `archived`. Drafts and published announcements can be edited (every edit audited); archived ones cannot. Archiving is final. Plain text only (DL-074).
- Audience: `all_members` or `staff` (anyone holding a role).

## 4. Domain events

Emitted after commit on the in-process bus (DL-018).

| Event                                                       | Emitted by               | Planned subscribers                                  |
| ----------------------------------------------------------- | ------------------------ | ---------------------------------------------------- |
| `member.created`, `member.updated`, `member.status_changed` | members                  | reports cache, Future C (birthdays)                  |
| `attendance.recorded`                                       | attendance               | Future B (visitor journey)                           |
| `payment.recorded`, `payment.voided`                        | subscriptions, breakfast | follow-ups (close a payment follow-up automatically) |
| `card.issued`, `card.replaced`                              | cards                    | —                                                    |
| `follow_up.completed`                                       | follow-ups               | —                                                    |
| `finance_entry.recorded`, `finance_entry.corrected`         | finance                  | —                                                    |
| `role.assigned`, `role.ended`                               | units                    | executive dashboard "recent role changes"            |

## 5. Mapping from Brief-2 §8 entities

| Brief-2 entity                                      | Implemented as                                           | Note                                                                                           |
| --------------------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Organization, Country, Region, Chapter              | `tenants` with `level` and `parent_tenant_id`            | DL-031                                                                                         |
| Department, Team                                    | `org_units` (`type`: department, sub_unit)               | DL-032                                                                                         |
| TeamMembership, UserRole, UserChapterAccess         | `unit_assignments` (member × unit × role × dates)        | Chapter access follows from holding any assignment or a member record                          |
| User, Role, Permission, RolePermission              | same names                                               | —                                                                                              |
| Member, MembershipCard                              | `members`, `membership_cards`                            | —                                                                                              |
| MembershipStatusHistory                             | `membership_status_history`                              | M1                                                                                             |
| SubscriptionType                                    | `subscription_plans`                                     | —                                                                                              |
| SubscriptionObligation                              | `member_subscriptions`                                   | —                                                                                              |
| SubscriptionPayment                                 | `subscription_payments`                                  | —                                                                                              |
| Meeting, MeetingType, AttendanceRecord              | `meetings` (`type` enum), `attendance_records`           | Meeting type is an enum: Monday, breakfast, other. A table only if chapters need custom types. |
| BreakfastMeeting                                    | `breakfast_events` (1:1 with a breakfast `meetings` row) | —                                                                                              |
| TicketType, BreakfastRegistration, BreakfastPayment | `ticket_types`, `breakfast_tickets`, `ticket_payments`   | DL-042, DL-043                                                                                 |
| FinancialCategory, FinancialTransaction             | `finance_categories`, `finance_entries`                  | —                                                                                              |
| FinancialTransactionCorrection                      | void + linked replacement in `finance_entries`           | DL-045                                                                                         |
| FollowUp                                            | `follow_ups`                                             | —                                                                                              |
| Task, TaskAssignment                                | `tasks`, `task_assignees`, `task_updates`                | DL-048                                                                                         |
| Announcement                                        | `announcements`                                          | DL-049                                                                                         |
| AuditLog                                            | `audit_logs`                                             | —                                                                                              |
| FileAttachment                                      | `files` (storage key, owner entity, uploader)            | M1                                                                                             |
| SystemSetting                                       | `chapter_settings` (per chapter key/value)               | M1                                                                                             |
