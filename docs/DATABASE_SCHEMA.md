# Database Schema

PostgreSQL 17, managed by Prisma migrations. The source of truth for built tables is
[`apps/api/prisma/schema.prisma`](../apps/api/prisma/schema.prisma) plus the hand-written SQL in
its migrations. This document explains it and shows the planned additions.

## 1. Conventions

| Rule            | Detail                                                                                                                                              |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Names           | snake_case tables (plural) and columns; Prisma models in PascalCase mapped with `@@map`.                                                            |
| Keys            | UUID primary keys (`id`). Composite keys only for pure join tables (`role_permissions`, `tenant_counters`).                                         |
| Tenant boundary | Every chapter-owned table has `tenant_id NOT NULL`. Global tables: `users`, `sessions`, `permissions`, system `roles` (`tenant_id` null).           |
| Timestamps      | `created_at`, and `updated_at` on mutable tables, as `timestamptz(3)`. Append-only tables have `created_at` only.                                   |
| Calendar dates  | `DATE` (DOB, meeting date, period start/end, assignment dates).                                                                                     |
| Money           | `amount_minor INTEGER` (pesewas) + `currency CHAR(3)` default `GHS`. Never floats, never a stored balance.                                          |
| Deletion        | Members: status `archived`, or erase (anonymise). Attendance: `deleted_at` soft delete. Payments, finance entries, audit: never deleted (triggers). |
| Idempotency     | Recording tables have `idempotency_key`, unique per tenant.                                                                                         |
| Enums           | Postgres enums for closed sets that code branches on. Open, chapter-configurable lists are tables (plans, categories, ticket types, roles).         |

## 2. Entity-relationship diagram

Solid entities are built. Entities whose comment starts with **planned** are designed but not yet
migrated; the milestone is given. Columns shown are the meaningful ones; every table also has the
timestamps above.

```mermaid
erDiagram
    tenants ||--o{ tenants : "parent of"
    tenants ||--o{ org_units : has
    tenants ||--o{ members : has
    tenants ||--o{ chapter_settings : configures

    users ||--o{ sessions : has
    users |o--o{ members : "logs in as (one per chapter)"
    members ||--o{ invitations : "invited via"

    org_units ||--o{ org_units : "parent of"
    org_units ||--o{ unit_assignments : has
    members ||--o{ unit_assignments : holds
    roles ||--o{ unit_assignments : grants
    roles ||--o{ role_permissions : has
    permissions ||--o{ role_permissions : "granted by"

    members ||--o{ membership_status_history : "status changes"
    members ||--o{ membership_cards : has
    membership_cards |o--o| membership_cards : replaces
    imports ||--o{ import_rows : stages
    imports |o--o{ members : created

    subscription_plans ||--o{ member_subscriptions : defines
    members ||--o{ member_subscriptions : owes
    member_subscriptions ||--o{ subscription_payments : "paid by"

    meetings ||--o{ attendance_records : has
    members ||--o{ attendance_records : attends

    meetings ||--o| breakfast_events : "ticketed as"
    breakfast_events ||--|{ ticket_types : offers
    breakfast_events ||--o{ breakfast_tickets : has
    ticket_types ||--o{ breakfast_tickets : "priced by"
    members ||--o{ breakfast_tickets : holds
    breakfast_tickets ||--o{ ticket_payments : "paid by"

    members ||--o{ follow_ups : "is subject of"
    members ||--o{ follow_ups : "is assigned"
    org_units ||--o{ follow_ups : owns

    org_units ||--o{ tasks : owns
    tasks ||--|{ task_assignees : "assigned to"
    members ||--o{ task_assignees : works
    tasks ||--o{ task_updates : "history"

    finance_categories ||--o{ finance_entries : classifies
    finance_entries |o--o| finance_entries : corrects

    tenants ||--o{ announcements : publishes
    users ||--o{ audit_logs : acted
    files }o--|| tenants : "owned by"

    tenants {
        uuid id PK
        uuid parent_tenant_id FK "nullable"
        enum level "organization|country|region|chapter"
        string name
        string slug UK
        char2 country
        string timezone
        char3 currency
        string member_number_prefix "chapters only"
        string status
    }
    tenant_counters {
        uuid tenant_id PK
        string key PK
        int value
    }
    chapter_settings {
        uuid tenant_id PK
        string key PK
        jsonb value
        uuid updated_by
        timestamptz updated_at
    }
    users {
        uuid id PK
        string email UK "nullable"
        string phone UK "nullable, E.164"
        string password_hash "nullable until invite accepted"
        bool is_platform_admin
        string status
    }
    sessions {
        uuid id PK
        uuid user_id FK
        uuid tenant_id "nullable"
        uuid family_id
        string refresh_token_hash UK
        timestamptz expires_at
        timestamptz revoked_at
    }
    login_failures {
        uuid id PK
        string identifier_hash "HMAC of phone/email"
        string ip
        timestamptz created_at
    }
    invitations {
        uuid id PK
        uuid tenant_id
        uuid member_id FK
        string purpose "invite|reset"
        string token_hash UK
        timestamptz expires_at
        timestamptz used_at
    }
    roles {
        uuid id PK
        uuid tenant_id "null = system role"
        string key "UK with tenant_id"
        string name
    }
    permissions {
        string key PK
        string description
    }
    role_permissions {
        uuid role_id PK
        string permission_key PK
    }
    org_units {
        uuid id PK
        uuid tenant_id FK
        uuid parent_id FK "null = root"
        string path "UK with tenant_id"
        string name
        enum type "chapter|department|sub_unit"
        uuid lead_member_id FK "nullable"
    }
    unit_assignments {
        uuid id PK
        uuid tenant_id
        uuid member_id FK
        uuid unit_id FK
        uuid role_id FK
        date start_date
        date end_date "nullable = active"
    }
    members {
        uuid id PK
        uuid tenant_id FK
        uuid user_id FK "nullable; UK with tenant_id"
        string member_number "UK with tenant_id"
        string first_name
        string middle_name
        string last_name
        enum gender "nullable"
        date dob
        string phone "E.164"
        string email
        string profession
        string employer
        string professional_category
        string residential_address
        uuid photo_file_id FK "nullable, unique"
        date join_date
        enum status "pending|active|inactive|suspended|transferred|archived"
        jsonb custom_fields
        uuid import_id FK "nullable"
        timestamptz erased_at
        timestamptz deleted_at
    }
    membership_status_history {
        uuid id PK
        uuid tenant_id
        uuid member_id FK
        enum from_status "nullable"
        enum to_status
        date effective_date
        string reason
        uuid changed_by
    }
    membership_cards {
        uuid id PK
        uuid tenant_id
        uuid member_id FK
        string card_number "UK with tenant_id"
        string qr_token UK
        enum status "pending|issued|lost|revoked"
        date issued_at
        uuid replaces_card_id FK "unique; same member (trigger)"
        int print_count
        timestamptz last_printed_at
    }
    imports {
        uuid id PK
        uuid tenant_id
        string kind
        string file_sha256
        jsonb column_mapping
        enum status "uploaded|previewed|committed|reverted"
        uuid run_by
    }
    import_rows {
        uuid id PK
        uuid import_id FK
        int row_number "UK with import_id"
        jsonb raw
        jsonb normalised
        string outcome "new|duplicate|error"
        uuid created_entity_id
    }
    subscription_plans {
        uuid id PK
        uuid tenant_id
        string name "UK with tenant_id"
        int amount_minor
        char3 currency
        enum period "monthly|annual"
        bool active
    }
    member_subscriptions {
        uuid id PK
        uuid tenant_id
        uuid member_id FK
        uuid plan_id FK
        date period_start "UK with tenant, member, plan"
        date period_end
        int amount_due_minor
        int amount_paid_minor "cached sum of non-void payments"
        int amount_verified_minor "cached sum of verified, non-void payments"
        enum status "unpaid|partial|paid|waived|pending_verification"
        string waive_reason
    }
    subscription_payments {
        uuid id PK
        uuid tenant_id
        uuid member_subscription_id FK
        int amount_minor
        enum method "cash|mobile_money|bank_transfer|other"
        string reference
        timestamptz paid_at
        uuid recorded_by
        string idempotency_key "UK with tenant_id"
        timestamptz verified_at "set once"
        uuid verified_by "never the recorder (app rule, Q16)"
        timestamptz voided_at
        uuid voided_by
        string void_reason
    }
    meetings {
        uuid id PK
        uuid tenant_id
        enum type "monday|breakfast|other"
        date meeting_date "UK with tenant, type"
        string theme
        string speaker_name
        string venue
        enum status "scheduled|held|cancelled"
    }
    attendance_records {
        uuid id PK
        uuid tenant_id
        uuid meeting_id FK "UK with member_id"
        uuid member_id FK
        timestamptz checked_in_at
        enum method "manual|qr|geo"
        uuid recorded_by
        string idempotency_key "UK with tenant_id"
        jsonb location "reserved for Future A"
        timestamptz deleted_at
    }
    breakfast_events {
        uuid id PK "built M3"
        uuid tenant_id
        uuid meeting_id FK "UK"
        timestamptz sales_close_at
        text notes
    }
    ticket_types {
        uuid id PK "built M3"
        uuid tenant_id
        uuid breakfast_event_id FK
        string name "UK with event"
        int price_minor
        bool active
    }
    breakfast_tickets {
        uuid id PK "built M3"
        uuid tenant_id
        uuid breakfast_event_id FK
        uuid ticket_type_id FK
        string attendee_type "member (visitor reserved)"
        uuid member_id FK "UK with event"
        int amount_due_minor
        int amount_paid_minor "cached"
        int amount_verified_minor "cached"
        enum status "unpaid|partial|paid|pending_verification|cancelled"
        string cancel_reason "set iff cancelled"
    }
    ticket_payments {
        uuid id PK "built M3"
        uuid tenant_id
        uuid breakfast_ticket_id FK
        int amount_minor
        enum method
        string reference
        timestamptz paid_at
        uuid recorded_by
        string idempotency_key "UK with tenant_id"
        timestamptz verified_at
        timestamptz voided_at
        string void_reason
    }
    follow_ups {
        uuid id PK "built M3"
        uuid tenant_id
        uuid unit_id FK "owning unit"
        enum subject_type "member (visitor reserved)"
        uuid member_id FK
        uuid assignee_member_id FK "null iff pending"
        enum reason "subscription|breakfast_ticket|info_verification|absence|general"
        uuid related_id "obligation or ticket; nullable"
        text details
        date due_date
        enum status "pending|assigned|in_progress|completed|unsuccessful|rescheduled"
        text outcome_note "restricted"
        uuid created_by
        timestamptz completed_at
    }
    tasks {
        uuid id PK "built M4"
        uuid tenant_id
        uuid unit_id FK
        string title
        text description
        enum priority "low|normal|high"
        date due_date "optional"
        enum status "todo|in_progress|under_review|completed|cancelled"
        uuid created_by
        timestamptz completed_at
    }
    task_assignees {
        uuid task_id PK "built M4"
        uuid member_id PK
        timestamptz assigned_at
        uuid assigned_by
    }
    task_updates {
        uuid id PK "built M4; append-only"
        uuid task_id FK
        uuid author_user_id
        enum kind "comment|status_change"
        enum from_status
        enum to_status
        text body
    }
    finance_categories {
        uuid id PK "built M5"
        uuid tenant_id
        string name "UK with tenant, direction"
        enum direction "income|expense"
        bool active
    }
    finance_entries {
        uuid id PK "built M5; append-only"
        uuid tenant_id
        enum direction "income|expense"
        uuid category_id FK
        int amount_minor "> 0"
        char3 currency
        date entry_date
        text description
        string reference
        uuid attachment_file_id FK "set once"
        uuid recorded_by
        string idempotency_key "UK with tenant_id"
        timestamptz verified_at
        uuid verified_by
        uuid corrects_entry_id FK "nullable"
        timestamptz voided_at
        uuid voided_by
        string void_reason
    }
    announcements {
        uuid id PK
        uuid tenant_id
        string title "3-200 chars"
        text body "plain text, 1-10000 chars"
        enum audience "all_members|staff"
        enum status "draft|published|archived"
        timestamptz publish_at "set with published_by; required when published"
        uuid published_by
        timestamptz archived_at "set iff archived"
        uuid created_by
    }
    files {
        uuid id PK
        uuid tenant_id
        enum purpose "member_photo (finance_attachment planned M5)"
        string storage_key UK
        timestamptz bytes_removed_at
        string content_type
        int size_bytes
        int width
        int height
        string sha256
        uuid created_by
        timestamptz deleted_at
    }
    audit_logs {
        uuid id PK
        uuid tenant_id "nullable for platform actions"
        uuid actor_user_id
        string action
        string entity_type
        uuid entity_id
        jsonb before
        jsonb after
        string ip
        timestamptz created_at
    }
```

## 3. Tenant boundaries

- **Global:** `users`, `sessions`, `login_failures`, `permissions`, and `roles` with `tenant_id` null (system roles).
- **Per chapter:** everything else. The `forTenant` Prisma extension adds `tenant_id` to every query on these models.
- **Hierarchy:** `tenants.level` + `parent_tenant_id` (FGBMFI › Ghana › Greater Accra › chapter in the seed). Only `level = chapter` tenants own rows in per-chapter tables; members and org units are enforced by trigger (§4), the rest follow because they hang off members or units or are written only by chapter-scoped services.
- **Cross-chapter joins:** none. A user in two chapters holds two `members` rows, one per chapter.

## 4. Constraints beyond Prisma

Hand-written in migrations. Built:

| Object                                                                                                                                                                                                                                                                    | Purpose                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `membership_cards_one_issued_per_member` (partial unique)                                                                                                                                                                                                                 | At most one `issued` card per member.                                                                                                                              |
| `subscription_payments_append_only` trigger                                                                                                                                                                                                                               | Blocks DELETE; blocks UPDATE of amount, method, reference, paid_at, recorded_by and tenant_id; blocks any UPDATE of an already-voided row. (extended in M2, below) |
| `membership_status_history` `forbid_history_update` trigger                                                                                                                                                                                                               | Blocks UPDATE. DELETE is allowed only through the member FK cascade (import revert).                                                                               |
| `tenants_chapter_prefix_check`, `tenants_not_own_parent_check`                                                                                                                                                                                                            | A chapter must have a member-number prefix; a tenant can't be its own parent.                                                                                      |
| `membership_cards_replacement_same_member` trigger; `print_count >= 0` and not-own-replacement CHECKs                                                                                                                                                                     | A replacement card always replaces a card of the same member and chapter.                                                                                          |
| Unique `attendance_records (meeting_id, member_id)`, including soft-deleted rows                                                                                                                                                                                          | One record per member per meeting; a re-check-in restores a removed record instead of adding one. A partial index was considered and dropped in M1.                |
| `members_require_chapter`, `org_units_require_chapter` triggers                                                                                                                                                                                                           | Refuse members and units on an organisation, country or region tenant.                                                                                             |
| `subscription_payments_append_only` trigger (M2 version)                                                                                                                                                                                                                  | Also freezes `member_subscription_id`, `import_id`, `idempotency_key`, `created_at`; `verified_at`/`verified_by` may be set once.                                  |
| Amount CHECKs on `subscription_payments` (`> 0`), `subscription_plans` and `member_subscriptions` (`>= 0`, verified ≤ paid); verified pair both set or both null                                                                                                          | Brief-2 §10: amounts cannot be negative.                                                                                                                           |
| `ticket_payments_append_only` trigger (`forbid_ticket_payment_mutation`) and CHECKs (amount `> 0`, verified pair)                                                                                                                                                         | Same rules as dues payments (M3).                                                                                                                                  |
| `breakfast_event_on_breakfast_meeting` trigger                                                                                                                                                                                                                            | A breakfast event hangs off a meeting of type `breakfast` (M3).                                                                                                    |
| Composite FK `breakfast_tickets(ticket_type_id, breakfast_event_id)` → `ticket_types(id, breakfast_event_id)`                                                                                                                                                             | A ticket's type belongs to the ticket's own event (M3).                                                                                                            |
| CHECKs on `breakfast_tickets` (amounts `>= 0`, verified ≤ paid, `cancel_reason` set iff `cancelled`) and `ticket_types.price_minor >= 0`                                                                                                                                  | M3.                                                                                                                                                                |
| CHECKs on `follow_ups`: assignee iff not pending, `completed_at` iff closed, `related_id` only for dues and ticket reasons                                                                                                                                                | M3 (DL-070).                                                                                                                                                       |
| `task_updates_append_only` trigger; CHECKs: `tasks.completed_at` iff completed, `task_updates` shape per kind                                                                                                                                                             | M4 (DL-071).                                                                                                                                                       |
| `finance_entries_append_only` trigger (`forbid_finance_entry_mutation`): no deletes; verification, void and attachment set once; CHECKs: amount > 0, verified pair, void triple, `verified_by <> recorded_by`, not its own correction; composite FK (category, direction) | M5 (DL-045, DL-072).                                                                                                                                               |
| `announcements` CHECKs: title 3–200 and body 1–10,000 characters; `publish_at` and `published_by` set together; a published row has `publish_at`; `archived_at` set exactly when archived                                                                                 | M5 (DL-074).                                                                                                                                                       |
| `audit_logs_immutable` trigger                                                                                                                                                                                                                                            | Blocks UPDATE and DELETE.                                                                                                                                          |

Planned:

| Object                                                                                                                                                                         | Milestone | Purpose                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- | ------------------------------------------------- |
| RLS policies (`tenant_isolation`, role `chapter_app`) on `members`, `member_subscriptions`, `subscription_payments`, `breakfast_tickets`, `ticket_payments`, `finance_entries` | Built M6  | Second line of tenant isolation (DL-020, DL-075). |

## 5. Indexes

Every per-chapter table is indexed on `tenant_id` plus its hot filter columns: members by status,
phone, email and name; obligations by (period start, status); meetings by date; attendance by
member. New tables follow the same rule: `(tenant_id, <filter>)` for every list endpoint filter.

## 6. Migrations

- Change `schema.prisma`, run `pnpm db:migrate --name <change>`, commit the generated SQL.
- Never edit an applied migration. Data backfills go in the same migration as the column they fill.
- Enum changes that remove a value (e.g. `visitor` from member status, DL-035) need a data step first: map existing rows, then alter the type.
- Production: `db:deploy` then `db:sync-roles`.
