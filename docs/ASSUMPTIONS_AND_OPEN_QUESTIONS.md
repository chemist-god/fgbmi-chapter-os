# Assumptions and Open Questions

Brief-2 §16 Rule 3: where a requirement is unclear we record the uncertainty, explain its impact,
propose a sensible default, and mark it as awaiting confirmation. We never invent subscription
amounts, payment schedules, official member categories, department structures or financial rules.

The technical foundation does not wait for these answers. Each default below is configurable data
or a reversible setting unless the table says otherwise.

**How to answer:** reply with the question ID and the answer. The answer goes into the "Answer"
column, the linked decision in [DECISION_LOG.md](DECISION_LOG.md) moves to Accepted, and any
seeded placeholder is replaced.

---

## 1. Questions for chapter leaders

Ordered by how much they block upcoming work. **Blocks** names the roadmap milestone that needs the
answer ([ROADMAP.md](ROADMAP.md)).

### Scope conflicts between the two briefs (answer first)

| ID  | Question                                                                                                                                     | Impact                                                                  | Default in use                                                                                                 | Blocks | Answer |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------ | ------ |
| Q23 | Brief-1 (29 Nov) put **first-timer / visitor tracking** in the first release. Brief-2 lists it as a future module. Which applies?            | About one milestone of work; affects breakfast tickets for non-members. | Deferred, per Brief-2 (DL-041). Follow-ups and tickets keep a subject-type column so visitors plug in later.   | M3     |        |
| Q24 | Brief-1 said the Secretary keeps using WhatsApp and excluded announcements. Brief-2 asks for a lightweight announcements module. Include it? | Small (one table, three screens).                                       | Included, minimal (DL-049); built on this default in M5, written and published by the Secretary only (DL-074). | M5     |        |

### Membership

| ID  | Question                                                                                     | Impact                                              | Default in use                                                                                                | Blocks           | Answer |
| --- | -------------------------------------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------- | ------ |
| Q1  | What is on the official FGBMFI membership registration form, and which fields are mandatory? | Member form, import mapping, validation.            | Only first name, last name and phone (or email) are required. Unknown fields go in `custom_fields`.           | Pilot (M6)       |        |
| Q13 | Is there an existing membership numbering convention?                                        | Card printing; imported numbers.                    | `YEA-0001` per chapter; imported numbers kept as-is.                                                          | Card printing    |        |
| Q14 | Who approves new members? Does a new registration start as **Pending** until approved?       | Status workflow; who holds `members.change_status`. | New members created by Membership start **Active**; imports may set **Pending**. Membership Lead can approve. | M1               |        |
| Q15 | What are the official membership statuses? Is **Suspended** used, and by whom?               | Status list and transitions.                        | Brief-2 list: Pending, Active, Inactive, Suspended, Transferred, Archived (DL-035).                           | M1               |        |
| Q27 | Which member details may an ordinary member see about **other** members in the directory?    | Member-facing directory.                            | Ordinary members see no directory at all, only their own profile.                                             | Member directory |        |

### Subscriptions

| ID  | Question                                                                                                                                            | Impact                                | Default in use                                                                                                                   | Blocks | Answer |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------ | ------ |
| Q2  | What subscription types exist, what are the amounts, and how often are they paid?                                                                   | Plans and dues generation.            | Plans are data. The seeded plan is a **demo placeholder** and must be replaced before real use.                                  | Pilot  |        |
| Q16 | Who verifies payments? Must a payment be verified before it counts as paid?                                                                         | Obligation status; dashboard figures. | Verification recorded but not required to count (`payments.require_verification` off; DL-040).                                   | M2     |        |
| Q17 | Are there arrears (carried-over unpaid dues) or waivers? Who may waive?                                                                             | Dues generation; waiver permission.   | No automatic arrears: each period is its own obligation and unpaid ones stay outstanding. Finance Lead may waive, with a reason. | M2     |        |
| Q25 | Brief-2 says the Membership Administrator "tracks" subscription and breakfast payments. May membership staff **record** payments, or only see them? | Permission matrix.                    | See and follow up only; Finance records and verifies (DL-065).                                                                   | M2     |        |

### Breakfast meetings

| ID  | Question                                                                  | Impact                            | Default in use                                                        | Blocks | Answer |
| --- | ------------------------------------------------------------------------- | --------------------------------- | --------------------------------------------------------------------- | ------ | ------ |
| Q10 | What does a ticket cost? Is it the same for everyone?                     | Ticket types.                     | No price is seeded; Finance sets it per event.                        | M3     |        |
| Q18 | What are the official ticket categories?                                  | Ticket types.                     | One category, "Standard", created with each event; more can be added. | M3     |        |
| Q19 | Can non-members attend? Can attendees pay in parts? Who confirms payment? | Attendee model; partial payments. | Members only in v1 (Q23). Partial payments allowed. Finance confirms. | M3     |        |

### Attendance

| ID  | Question                                                                                      | Impact                      | Default in use                                                                                          | Blocks | Answer |
| --- | --------------------------------------------------------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------- | ------ | ------ |
| Q5  | How is attendance recorded today, and by whom? Manual check-in, QR scan of the card, or both? | Door screen; card printing. | Manual search-and-tap is live. QR check-in works in the API; the camera screen waits for printed cards. | —      |        |

### Finance

| ID  | Question                                                                                                                   | Impact                              | Default in use                                                                   | Blocks | Answer |
| --- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- | -------------------------------------------------------------------------------- | ------ | ------ |
| Q3  | Which income and expense categories are officially used? Should dues and ticket receipts post to the ledger automatically? | Categories; double-counting risk.   | Brief-2's list is seeded as **editable placeholders**. No auto-posting (DL-044). | M5     |        |
| Q6  | Who may see finance data?                                                                                                  | Permission matrix.                  | Presidency and Finance only (DL-064).                                            | M5     |        |
| Q20 | Are opening balances needed? How are financial reports prepared today, and for which periods (monthly, quarterly, yearly)? | Reports; possible balance snapshot. | No opening balance; reports by any date range, with month and year presets.      | M5     |        |
| Q26 | Who records and who verifies finance entries? Should one person be barred from verifying their own entry?                  | Verification rule.                  | Finance Lead verifies; a user cannot verify an entry they recorded.              | M5     |        |

### Departments and roles

| ID  | Question                                                                                                                                      | Impact                            | Default in use                                                                                                                                                                                                                                                                                                                  | Blocks | Answer |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ------ |
| Q7  | What are the exact role titles and reporting lines? Is there a Treasurer separate from the Finance Lead?                                      | Role names.                       | Role names in [RBAC.md](RBAC.md). Roles are data, so renaming needs no code.                                                                                                                                                                                                                                                    | Pilot  |        |
| Q21 | Which departments officially exist, and who leads each? May department heads create sub-units without approval? What may sub-team leaders do? | Unit tree seed; `team_lead` role. | Seeded: Presidency, Membership, Finance, Publicity. Heads create sub-units in their own subtree freely (audited). Generic Team Lead role with task and follow-up rights in its subtree (DL-071); only holders of follow-up rights can appoint one — confirm whether team leads outside Membership should have follow-up rights. | M4     |        |

### Membership cards

| ID  | Question                                                                                            | Impact                      | Default in use                                                                     | Blocks        | Answer |
| --- | --------------------------------------------------------------------------------------------------- | --------------------------- | ---------------------------------------------------------------------------------- | ------------- | ------ |
| Q12 | Who designs and prints the cards, and what file do they need from us (CSV, QR images, print sheet)? | Print export format.        | CSV with member number, name, card number, QR token and photo link.                | Card printing |        |
| Q22 | What must appear on the card? Who authorises issuing a card?                                        | Export columns; permission. | Membership Lead issues cards (`cards.manage`). No layout or branding is generated. | Card printing |        |

### Platform, privacy and hosting

| ID  | Question                                                                                                                                                          | Impact                                    | Default in use                                                                                                                                                                                                 | Blocks | Answer |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ------ |
| Q8  | Should ordinary members log in during the first release, or staff only?                                                                                           | Invitations; support load.                | Staff first. Member logins are issued on request.                                                                                                                                                              | Pilot  |        |
| Q9  | Are there FGBMFI national or international rules on member data?                                                                                                  | Retention; visibility.                    | Follow Ghana's Data Protection Act, 2012 (Act 843): least privilege, export and erase on request.                                                                                                              | Pilot  |        |
| Q28 | How long should records of archived or departed members be kept?                                                                                                  | Retention policy.                         | Kept indefinitely; erase on request.                                                                                                                                                                           | Pilot  |        |
| Q29 | Where may member photos and other uploads be stored? A cloud provider outside Ghana (e.g. Cloudflare R2, AWS) may count as a cross-border transfer under Act 843. | Storage driver; hosting; consent wording. | Cloudinary is the chosen direction and its driver is built (DL-081). Before real members' photos go there, someone must confirm the Act 843 position and the consent wording. Development stays on local disk. | Pilot  |        |
| Q11 | Does the chapter have a domain name?                                                                                                                              | Hosting and cookies (DL-013).             | Same-origin rewrite on the hosting provider's domain.                                                                                                                                                          | Pilot  |        |

Q4 (the first-timers' "course") is parked with Q23: it only matters if visitors come into scope.

---

## 2. Assumptions in force

Each is the simplest reversible choice; the linked decision has the reasoning.

1. One chapter is configured: Young Executives, Accra; timezone Africa/Accra; currency GHS. (DL-030, DL-031)
2. Login works with phone or email; phone is the primary option in the UI. (DL-014)
3. No email or SMS is sent. Invitation and reset links are shared on WhatsApp by an authorised user. (DL-015)
4. The seeded subscription plan, finance categories and role names are placeholders. The seed labels them so, and they must be replaced from the answers above before real data goes in.
5. Subscription and ticket payments are not posted to the finance ledger. (DL-044)
6. Recorded finance figures are never presented as the bank balance. (DL-046)
7. Absentee means missing the last 3 Monday meetings; the chapter can change the number in Settings, and a report can ask for another.
8. Only the Finance Lead verifies dues payments, and never one they recorded themselves. Verification is off by default, so unverified payments still count as paid until the Presidency switches it on. (DL-040, Q16)
9. Follow-ups are suggested by the system but always assigned by a person.
10. All demo data is fictional. The seed must never run against production.

---

## 3. Answered

None yet. Answers move here with the date and who gave them.
