# Role-Based Access Control

Who can do what, and how the system enforces it. The source of truth is code:
[`packages/shared/src/permissions.ts`](../packages/shared/src/permissions.ts) (catalogue and system
roles) and [`apps/api/src/policy/policy.ts`](../apps/api/src/policy/policy.ts) (the policy). The
matrix test in `policy.spec.ts` fails if a role's permissions change without the test changing,
so this document and the code can't drift silently.

## 1. Model

```
User ──(linked to)── Member ──holds──> Assignment = (member, unit, role, start_date, end_date?)
                                                  role ──> permission keys
```

- **Permissions** are keys of the form `resource.action` (`members.update`, `subscription_payments.void`).
- **Roles** are named bundles of permission keys, stored as data. System roles are synced from code on every deploy (`db:sync-roles`); a chapter can add its own roles later without code changes.
- **Assignments** give a member a role on a unit for a period. A person may hold several (Brief-2 §4: a member who is also a departmental lead). Ending an assignment removes access on the next request; history is kept.
- **Platform administrator** (Brief-2's Super Administrator) is a flag on the user, not a chapter role. It opens only the `/platform/*` routes (create chapters, platform settings). It grants **no** access to chapter data.
- **Self permissions** (`self.read_profile`, `self.read_attendance`, `self.read_subscriptions`, `self.read_card`) are implicit for every user linked to a member. They reach that member's own records only.

### 1.1 Scope rules

| Kind of permission | Where it applies                                                          | Examples                                              |
| ------------------ | ------------------------------------------------------------------------- | ----------------------------------------------------- |
| Chapter-scoped     | Holding the key on any unit grants it across the chapter.                 | `members.read`, `subscription_payments.record`        |
| Unit-scoped        | Only within the subtree of the unit where it is held (path-prefix check). | `units.manage`, `tasks.manage`, `follow_ups.manage`   |
| Self               | Records whose `member_id` is the actor's own member.                      | `self.read_profile`                                   |
| Assigned           | Records assigned to the actor.                                            | `follow_ups.update_assigned`, `tasks.update_assigned` |

### 1.2 Enforcement

1. Every route declares `@RequirePermission('key')`. A global guard denies any route without a declaration (default deny).
2. Services call `policy.assert(...)` for record-level checks (subtree, self, assigned).
3. List endpoints apply `policy.scopeFilter(...)` in the query, so they never return rows the user can't see.
4. Serializers drop fields the actor may not see (field-level privacy, §4).
5. Cross-chapter access returns **404**, not 403.
6. **No privilege escalation:** a lead may assign only roles whose permissions they hold, only within their subtree. The Presidency holds `roles.assign_any`; every assignment is audited.

## 2. Brief-2 roles → system roles

Role names are placeholders until Q7 is answered (DL-062). Renaming is a data change.

| Brief-2 role                        | System role(s)                                                                          | Assigned on                      |
| ----------------------------------- | --------------------------------------------------------------------------------------- | -------------------------------- |
| A. Super Administrator              | `is_platform_admin` user flag                                                           | —                                |
| B. Chapter President                | `president`                                                                             | Chapter root                     |
| C. Vice President                   | `vice_president` (same permissions as President until the chapter defines a difference) | Chapter root                     |
| D. Membership Administrator         | `membership_lead`; narrower helper: `membership_officer`                                | Membership department / sub-unit |
| E. Finance Administrator            | `finance_lead`; narrower helper: `finance_officer`                                      | Finance department / sub-unit    |
| F. Department / Team Lead           | Department-specific lead roles; generic `team_lead` (built M4, DL-063, DL-071)          | The department or sub-unit led   |
| G. Secretary / Communications Admin | `secretary`                                                                             | Chapter root                     |
| H. General Member                   | implicit self permissions (no role needed)                                              | —                                |
| (team member)                       | `unit_member`                                                                           | Any unit                         |
| (publicity)                         | `publicity_lead`                                                                        | Publicity department             |

## 3. Permission matrix

### 3.1 Built (modules Foundation, Membership, Attendance)

✓ = granted. Columns: **P/VP** President and Vice President · **Sec** Secretary · **ML** Membership Lead · **MO** Membership Officer · **FL** Finance Lead · **FO** Finance Officer · **PL** Publicity Lead · **UM** Unit Member.

| Permission                                                              | P/VP | Sec | ML  | MO  | FL  | FO  | PL  | UM  |
| ----------------------------------------------------------------------- | :--: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| `units.read`                                                            |  ✓   |  ✓  |  ✓  |  ✓  |  ✓  |  ✓  |  ✓  |  ✓  |
| `units.manage` (own subtree)                                            |  ✓   |     |  ✓  |     |  ✓  |     |  ✓  |     |
| `roles.read`                                                            |  ✓   |     |  ✓  |     |  ✓  |     |  ✓  |     |
| `roles.assign_any`                                                      |  ✓   |     |     |     |     |     |     |     |
| `users.invite`                                                          |  ✓   |     |  ✓  |     |  ✓  |     |     |     |
| `settings.manage`                                                       |  ✓   |     |     |     |     |     |     |     |
| `audit.read`                                                            |  ✓   |     |     |     |     |     |     |     |
| `members.read`                                                          |  ✓   |  ✓  |  ✓  |  ✓  |  ✓  |  ✓  |     |     |
| `members.read_pii`                                                      |  ✓   |  ✓  |  ✓  |     |     |     |     |     |
| `members.create` / `update` / `archive` / `erase` / `export` / `import` |      |     |  ✓  |     |     |     |     |     |
| `members.change_status` (approve, suspend, reinstate, …)                |      |     |  ✓  |     |     |     |     |     |
| `cards.read`                                                            |  ✓   |  ✓  |  ✓  |  ✓  |     |     |     |     |
| `cards.manage`                                                          |      |     |  ✓  |     |     |     |     |     |
| `subscriptions.read`                                                    |  ✓   |     |  ✓  |     |  ✓  |  ✓  |     |     |
| `subscription_plans.manage`                                             |      |     |     |     |  ✓  |     |     |     |
| `subscription_payments.record`                                          |      |     |     |     |  ✓  |  ✓  |     |     |
| `subscription_payments.void`                                            |      |     |     |     |  ✓  |     |     |     |
| `subscription_payments.verify` (never one's own recording; Q16)         |      |     |     |     |  ✓  |     |     |     |
| `subscriptions.waive`                                                   |      |     |     |     |  ✓  |     |     |     |
| `meetings.read`                                                         |  ✓   |  ✓  |  ✓  |  ✓  |  ✓  |  ✓  |  ✓  |  ✓  |
| `meetings.manage`                                                       |      |  ✓  |  ✓  |     |     |     |     |     |
| `attendance.read`                                                       |  ✓   |  ✓  |  ✓  |  ✓  |     |     |     |     |
| `attendance.record`                                                     |      |     |  ✓  |  ✓  |     |     |     |     |
| `attendance.delete`                                                     |      |     |  ✓  |     |     |     |     |     |
| `analytics.attendance`                                                  |  ✓   |  ✓  |  ✓  |     |     |     |     |     |
| `dashboard.executive`                                                   |  ✓   |  ✓  |     |     |     |     |     |     |
| `dashboard.membership`                                                  |  ✓   |     |  ✓  |     |     |     |     |     |

`users.invite` is limited: nobody can create a set-password link for a member who holds a permission
they do not have themselves (DL-080).

The President and Vice President **see** everything but **record** nothing by default (Brief-2 §4
B: "view"). The Secretary's executive dashboard omits finance widgets (DL-064).

### 3.2 Planned additions

Proposed grants, to be confirmed with Q6, Q16, Q24, Q25 and Q26. Rows marked ✓ are built and seeded. The Team lead role (M4) holds `units.read`, `units.manage`, `roles.read`, `members.read`, `meetings.read`, `tasks.*` and `follow_ups.manage` / `.update_assigned`, all within its own subtree.

| Permission (milestone)                                |       P/VP        | Sec | ML  | MO  |  FL   |  FO   | Team lead | Notes                                                                      |
| ----------------------------------------------------- | :---------------: | :-: | :-: | :-: | :---: | :---: | :-------: | -------------------------------------------------------------------------- |
| `breakfast.read` (M3 ✓)                               |         ✓         |  ✓  |  ✓  |  ✓  |   ✓   |   ✓   |           | Event, tickets, not-yet-paid list                                          |
| `breakfast.manage` (M3 ✓)                             |                   |     |     |     |   ✓   |       |           | Events, ticket types, tickets                                              |
| `ticket_payments.record` / `.void` / `.verify` (M3 ✓) |                   |     |     |     | ✓/✓/✓ | ✓/–/– |           | Same pattern as dues                                                       |
| `follow_ups.manage` (M3 ✓, unit-scoped)               |                   |     |  ✓  |     |       |       |     ✓     | Create, assign, read notes                                                 |
| `follow_ups.update_assigned` (M3 ✓)                   |                   |     |  ✓  |  ✓  |       |       |     ✓     | Assignees record outcomes                                                  |
| `follow_ups.read` (M3 ✓)                              |         ✓         |     |  ✓  |     |       |       |           | Counts for P/VP; no notes                                                  |
| `tasks.manage` (M4 ✓, unit-scoped)                    |         ✓         |     |  ✓  |     |   ✓   |       |     ✓     | Create, assign, review, close in own subtree; also Publicity Lead (DL-071) |
| `tasks.update_assigned` (M4 ✓)                        | every system role |     |     |     |       |       |           | Update status, comment                                                     |
| `finance.read` (M5 ✓)                                 |         ✓         |     |     |     |   ✓   |   ✓   |           | Entries and summaries (Q6)                                                 |
| `finance_entries.record` (M5 ✓)                       |                   |     |     |     |   ✓   |   ✓   |           |                                                                            |
| `finance_entries.verify` / `.correct` (M5 ✓)          |                   |     |     |     |   ✓   |       |           | Never on own entry (Q26)                                                   |
| `finance_categories.manage` (M5 ✓)                    |                   |     |     |     |   ✓   |       |           |                                                                            |
| `announcements.manage` / `.publish` (M5 ✓)            |                   |  ✓  |     |     |       |       |           | Q24                                                                        |
| `dashboard.finance` (M5 ✓)                            |         ✓         |     |     |     |   ✓   |   ✓   |           |                                                                            |

### 3.3 Reports (built M2)

A report has no permission of its own: it requires the permission that already guards its data
(`REPORTS` in `packages/shared/src/reports.ts`), so a report can never show more than the screens
do. Columns marked as personal data (email, gender, date of birth, employer, address) are dropped
for anyone without `members.read_pii`, in JSON, CSV and XLSX alike. Ordinary members can run no
report. Every run, including the on-screen preview, writes a `report.run` audit row with the
filters, the format, the row count and the columns that left the system. The `tasks` report's
permission is unit-scoped, so its rows are limited to the caller's managed subtrees, as on the
tasks screen.

## 4. Field-level privacy (members)

| Field group                                                 | Who sees it                                                                       |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Name, member number, status, phone                          | `members.read`                                                                    |
| DOB, gender, email, employer, address, photo, custom fields | `members.read_pii`                                                                |
| Own record, all fields                                      | the member (self)                                                                 |
| Follow-up outcome notes                                     | assignee and `follow_ups.manage` for the follow-up's unit; never in the audit log |
| Any finance record                                          | finance permissions only; never ordinary members (Brief-2 §12)                    |

Ordinary members have no directory access until Q27 defines what they may see of others.

## 5. Menu visibility

The sidebar (`apps/web/src/components/app-shell.tsx`) shows an item only if the user holds its
permission. Target menu, following Brief-2 §11.2:

| Section       | Item                     | Permission                                                                                                                                                                 | Status                           |
| ------------- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| Overview      | Dashboard                | any                                                                                                                                                                        | Built                            |
| Membership    | Members                  | `members.read`                                                                                                                                                             | Built                            |
|               | Membership cards         | `cards.read`                                                                                                                                                               | M1 (today inside member profile) |
|               | Subscriptions            | `subscriptions.read`                                                                                                                                                       | Built                            |
|               | Attendance               | `analytics.attendance`                                                                                                                                                     | Built                            |
|               | Follow-ups               | `follow_ups.read` or assigned                                                                                                                                              | M3                               |
| Meetings      | Meetings                 | `meetings.read`                                                                                                                                                            | Built                            |
|               | Door check-in            | `attendance.record`                                                                                                                                                        | Built                            |
|               | Breakfast meetings       | `breakfast.read`                                                                                                                                                           | M3                               |
| Finance       | Transactions, Categories | `finance.read`                                                                                                                                                             | M5                               |
| Organization  | Units & roles            | `units.read`                                                                                                                                                               | Built                            |
|               | Tasks                    | `tasks.manage` or assigned                                                                                                                                                 | M4                               |
| Communication | Announcements            | `announcements.manage`; members see published ones on the dashboard                                                                                                        | Built                            |
| Reports       | Reports & exports        | the permission of any report (membership register: `members.read`; status changes: `members.read_pii`; payments: `subscriptions.read`; attendance: `analytics.attendance`) | Built M2                         |
| System        | Settings                 | `settings.manage`                                                                                                                                                          | M1                               |
|               | Audit log                | `audit.read`                                                                                                                                                               | API built; page M1               |
| Me            | My profile               | self                                                                                                                                                                       | Built                            |
