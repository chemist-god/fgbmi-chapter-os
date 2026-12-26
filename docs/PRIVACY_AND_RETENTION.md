# Privacy notice and retention policy — DRAFT for review

**Status: draft, not in force.** Written for the chapter's executives to review with a legal adviser
before go-live (ROADMAP M6 item 5; PRD §6 Privacy). Nothing here has been decided. Items marked
**[decide]** need an answer, and none of the proposed periods is built yet. It reflects what the
system does on 17 Dec 2026.

The Data Protection Act, 2012 (Act 843) applies to the chapter as the body that decides why and
how member data is processed (the data controller). Points to confirm with the adviser:

- whether the chapter, or FGBMFI Ghana on its behalf, must register with the Data Protection
  Commission;
- whether hosting outside Ghana is allowed (Q29);
- which legal basis applies to each purpose (consent, membership agreement, legitimate interest);
- whether national or international FGBMFI rules on member data apply (Q9).

## Part A — Privacy notice (for members)

_The text members would see, for example on the login page and the membership form._

**Who we are.** FGBMI Young Executives — Accra chapter ("the chapter") keeps a membership system,
Chapter OS, to run the chapter. Contact for privacy questions: **[decide: name, email, phone]**.

**What we keep about you**

| What                                                                     | Why                                                          |
| ------------------------------------------------------------------------ | ------------------------------------------------------------ |
| Name, member number, phone, status, join date                            | To know who our members are and contact you                  |
| Email, gender, date of birth, profession, employer, address, photo       | Membership records, cards, birthdays (later), business links |
| Attendance at meetings                                                   | Attendance records and follow-up when you have been away     |
| Dues and breakfast tickets you owe and pay (amounts, dates, references)  | To track what is paid; the chapter never handles your money  |
| Follow-up calls and their notes                                          | Pastoral and membership care                                 |
| Roles you hold and tasks you are given                                   | Running departments and teams                                |
| If you have a login: email or phone, a scrambled password, login history | Security of your account                                     |

**Who can see it.** Only office holders whose role needs it. For example, finance records are
seen only by the Presidency and Finance, and personal details such as date of birth and address
only by those with that permission. Every access to sensitive records is logged. Your details
are never published on a public website.

**Where it is kept.** On the chapter's database server **[decide: provider and country (Q29)]**,
with daily backups kept for at least 7 days.

**Your rights.** You may see the record we hold about you (your profile in the app, or ask
Membership); have it corrected; and ask for your personal details to be erased when you leave
(see Part B for what remains). Contact **[decide]** to exercise these rights.

**How long we keep it.** See Part B.

## Part B — Retention policy (for the executives)

| Data                                      | What the system does today                                                                                                                                                                                          | Proposed **[decide]**                                                                                                                         |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Active members' records                   | Kept                                                                                                                                                                                                                | Kept while a member                                                                                                                           |
| Archived, departed or transferred members | Kept indefinitely (Q28 default); erased on request                                                                                                                                                                  | Review 2 years after leaving; then erase personal details unless the member asks to stay on record                                            |
| Erasure ("erase member")                  | Replaces the name with "Erased Member"; clears contacts, DOB, gender, profession, employer, address, photo, custom fields and the login; keeps member number, attendance and payments, without the person's details | As today; also redacts audit entries and import rows (DL-078)                                                                                 |
| Dues, ticket payments, ledger entries     | Kept; append-only (cannot be deleted)                                                                                                                                                                               | Keep at least as long as Ghanaian accounting and tax rules require (**confirm with the Finance Lead or an accountant**), then archive         |
| Audit log                                 | Kept indefinitely; holds IP addresses and before/after values of changes, which can include personal details                                                                                                        | Keep 6 years. **Built (DL-078):** erasure replaces the member's personal values in old entries with "[erased]", keeping who did what and when |
| Import files' rows                        | Raw spreadsheet rows (with personal details) kept after the import is committed or undone                                                                                                                           | **Built (DL-078):** raw rows cleared 30 days after commit or undo, and at once on erasure                                                     |
| Sessions (logins)                         | Kept after expiry; hold IP address and browser name                                                                                                                                                                 | **Built (DL-078):** deleted 90 days after expiry or logout                                                                                    |
| Failed-login records                      | Phone or email stored only as a keyed hash; cleared on a successful login                                                                                                                                           | **Built (DL-078):** deleted after 24 hours                                                                                                    |
| Member photos and receipts                | Photo deleted when replaced or erased; receipts kept with their entry                                                                                                                                               | As today                                                                                                                                      |
| Backups                                   | Provider's daily backups, ≥ 7 days (PRD)                                                                                                                                                                            | 7–30 days; erased data disappears from backups when they age out                                                                              |

### Decisions needed before go-live

1. Contact person for privacy questions, and whether to register with the Data Protection
   Commission.
2. Hosting provider and country (Q29).
3. Retention periods in the table above (Q28), especially for financial records.
4. Confirm the defaults built in DL-078: audit redaction on erasure, and the daily purge of
   import rows, sessions and failed-login records with the periods above. Each period is one
   constant (`RETENTION` in `apps/api/src/retention/retention.service.ts`).
5. Where members see this notice: on the login page, the membership form, or both.
