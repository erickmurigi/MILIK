# Milik Legal: Phase 1 technical plan

Status: draft, 7 Dec 2026. Nothing is built yet. Assumptions marked **[verify]** wait on the advocate interviews (`advocate-interview-script.md`).

## Decisions already made

- **Clients are reused.** A legal client is a normal `Client` record (`modules/clients/models/Client.js`). That gives us invoices, receipts, credit notes, withholding tax certificates, eTIMS, statements, the portal, interactions and collections with no new code.
- **Milik Legal is its own app.** It has its own module flag, its own tile in the app switcher and on the website, and its own permissions.
- **Pricing is decided later.** Nothing in Phase 1 assumes a pricing model.

## 1. Where the code lives

| Layer | Location | Notes |
|---|---|---|
| API | `MilikApi/modules/legal/{models,controllers,routes,services,test}` | Same layout as `modules/clients`. Self-contained, so it's safe alongside other sessions' work. |
| Module flag | `Company.modules.legal` + `utils/companyModules.js` defaults | Off by default. |
| Permissions | `utils/accessMatrix.js`, `moduleKey: 'legal'` | Resources listed in section 7. |
| Web app | `MilikClient/src/pages/Legal/*`, routes `/legal/*` | Follows the Milik UI standard, tab-state rules and `usePagedList`. |
| App switcher | `components/StartMenu/StartMenu.jsx` | New tile "Milik Legal". |
| Mobile | `MilikMobile/app/(legal)/*` | Diary, record outcome, timer. |
| Website | `src/site/config.js` APPS + `moreProducts.js` | Added once Phase 1 can be demoed (see section 10). |

Every controller resolves the business with the shared `resolveBusinessId` and is scoped by `business`, like the rest of the system.

## 2. Changes to existing code (kept small)

1. **`Client`**: add `idNumber` (national ID or passport) with a partial index on `{business, idNumber}`. It's needed for the conflict check and KYC. Optional field, so nothing breaks.
2. **`ClientInvoice`**:
   - add `legalMatter` (ref, default null) and an index on `{business, legalMatter}`;
   - on each line, add `legalSource: { kind: "time"|"disbursement"|"fixed"|"scale", ids: [ObjectId] }`;
   - `series: "FN"` gives fee notes their own numbering.
3. **`FinancialLedgerEntry`**: add the source types `legal_trust_receipt`, `legal_trust_payment`, `legal_trust_transfer`.
4. **`Company.modules`**: add `legal: Boolean`.
5. **Trial / lead lists** (`routes/trial.js`, `trialLeadService`, `trialRequestMailer`): add `legal`.

No other Clients-module behaviour changes. Fee notes post through the existing `clientInvoicePostingService` and `postClientInvoiceLedger`.

## 3. New models (`modules/legal/models`)

### LegalSettings (one per company)
- **Matter numbering:**
  - format template (for example `{PREFIX}/{AREA}/{YYYY}/{SEQ:4}`);
  - practice areas;
  - matter types, each with an ordered list of stages.
- **Deadline templates:** per matter type, a list of `{trigger, offsetDays, label}`. Firm-defined, never hard-coded law.
- **Time:** billing unit in minutes (default 6), and a default hourly rate per user.
- **Fee notes:**
  - `feeNoteApprovalRequired` (default true);
  - `etimsTiming: "on_fee_note" | "on_payment"` **[verify]**;
  - interest rate and grace period, default 14% a year after 30 days **[verify]**.
- **Trust:**
  - client bank accounts (refs to ChartOfAccount cashbooks flagged as client money);
  - `dualApprovalThreshold` (KES; payments out above this need two approvers; 0 means always).
- **Reminders:**
  - daily digest time (default 06:00);
  - day-before reminder on/off;
  - SMS the client on/off by default.

### LegalMatter
- `business`, `matterNumber` (unique per business), `client` (Client), `title`.
- `practiceArea`, `matterType`, `stage`, `status`: `open | on_hold | closed | archived`.
- `court`: `{ name, station, division, caseNumber }`.
- `parties`: `[{ role, name, idNumber, taxPin, phone, representedBy }]`. Roles: plaintiff, defendant, applicant, respondent, interested party, opposing counsel, other.
- **People:** `responsibleAdvocate` (User), `team` [User], `originatingAdvocate`.
- **Fees:**
  - `feeArrangement`: `{ type: hourly|fixed|scale|retainer|mixed, fixedAmount, estimate, rateOverrides: [{user, rate}] }`;
  - no contingency type **[verify: Advocates Act s.46]**.
- **Dates and file:** `limitationDate`, and `fileLocation`: `{ place, heldBy, updatedAt }` for the physical file.
- **Access:** `restricted: Boolean`, `allowedUsers` [User]. The field is stored now and enforced as ethical walls in Phase 2.
- **Lifecycle:** `conflictCheck` (ref), `openedAt`, `closedAt`, `closedBy`, `closingNotes`.
- **Closing a matter is blocked while:**
  - it has unbilled time or disbursements;
  - the trust balance isn't zero;
  - any diary entry is still open.

### LegalConflictCheck
- Who it's for: `business`, `matter` (null until opened).
- What was searched: `searchedBy`, `searchedAt`, `terms`: `[{name, idNumber, taxPin}]`.
- What was found: `hits`, a snapshot of `[{ source: client|party|matter, refId, label, score }]`.
- The result: `status: clear | possible_conflict | conflict`.
- The override: `override: { by, at, reason }`, which needs the `legalConflicts:override` permission.
- **Matching:**
  - normalise names: lowercase, strip titles (Mr, Dr, Ltd, Limited), remove punctuation;
  - compare as a **set of name tokens**, so word order doesn't matter;
  - add a small edit-distance allowance for spelling;
  - an exact ID or KRA PIN match is always a hit.
- **Search scope:** clients, parties on every matter including closed ones, and opposing counsel.

### LegalDiaryEntry
- What it is: `business`, `matter`, `kind: mention | hearing | ruling | judgment | filing_deadline | task | meeting`.
- When and where: `startAt`, `endAt`, `court`/`courtroom`/`judicialOfficer`.
- Who: `attendingAdvocate` (User), and `notifyClient` (Boolean).
- `status: scheduled | done | adjourned | vacated | cancelled`.
- **Closing an entry:** `outcome` (text), `nextDate`, `nextKind`. Closing with a next date creates the next entry, linked through `previousEntry` / `nextEntry`.
- `remindersSent`: `[{ channel, to, at, smsLog }]`.
- **The rule that matters:** a `scheduled` entry whose `startAt` has passed counts as **unclosed**. It shows red on the dashboard and goes into the partner's daily digest until someone records the outcome. A hearing can't be closed without either a next date or a "matter concluded" flag.
- **Clash check:** on save, warn if the same advocate has another court entry within ±2 hours at a different station.

### LegalTimeEntry
- Who and what: `business`, `matter`, `user`, `date`, `narrative`.
- How long: `minutes`, `units` (rounded **up** to the billing unit), and `timerStartedAt` for a running timer.
- What it's worth: `rate` (a snapshot at entry time), `amount`, `billable`.
- `status: unbilled | billed | written_off`, with `feeNote` (ref) and `writeOff: {by, at, reason}`.

### LegalDisbursement
- What it is: `business`, `matter`, `date`, `category` (court fees, filing, search, process server, travel, other), `description`, `amount`.
- **VAT:** `vatable`, default false, because it's paid as the client's agent.
- **Who paid:** `paidFrom: office | client_account | unpaid` (unpaid means the supplier hasn't been paid yet).
  - **Office:** posts like an expense paid on the client's behalf, Dr disbursements receivable / Cr office bank, recovered on the fee note.
  - **Client account:** a trust payment (section 4). It doesn't go on the fee note as a charge, only as a "paid from your funds" line on the statement.
- `recoverable`, `status: unbilled | billed | written_off`, `feeNote`, `ledgerEntries`, `paymentVoucher` (ref, reusing the existing vouchers when paid from office).

### LegalTrustTransaction (the trust ledger)
- **The entry:** `business`, `client`, `matter`, `trustAccount` (ChartOfAccount cashbook), `date`, `amount` (always positive).
- **Who it's for:** `type` (below), `direction` (in or out relative to the client's balance), `payee`/`payer`, `method`, `reference`.
- **Types:** `receipt | payment | transfer_to_office | transfer_between_matters | interest_credit | opening_balance | reversal`.
- **Links:** `feeNote` (required for `transfer_to_office`), `relatedTransaction` (pairs and reversals).
- **Approvals:**
  - `approvals: [{ user, at }]`;
  - `status: pending_approval | posted | rejected | reversed`;
  - `stakeholder: Boolean` marks money held as stakeholder, reported separately.
- **Books:** `ledgerEntries`, `journalGroupId`, `createdBy`.
- **No deletes and no edits once posted.** Mistakes are corrected with a `reversal` entry that points back to the original.

### LegalTrustBalance (a running balance, used for the negative-balance guard)
- One row per `{business, client, matter, trustAccount}`, holding `balance`.
- It's updated **in the same Mongo transaction** as the trust entry, using a conditional update: `findOneAndUpdate({ ..., balance: { $gte: amount } }, { $inc: { balance: -amount } })`.
- If no row matches, the payment is refused. That makes "never below zero" hold **even with two clerks paying out at the same second**.
- The real source of truth is still the sum of the trust entries. A nightly integrity job recomputes it, compares, and alerts on any difference.

### LegalTrustReconciliation (the monthly three-way reconciliation)
- `business`, `trustAccount`, `periodEnd`.
- Three figures and their differences:
  - `bankBalance`, from the existing BankReconciliation for that cashbook;
  - `cashbookBalance`, from the GL;
  - `clientLedgerTotal`, the sum of LegalTrustBalance;
  - `differences`.
- `status: draft | signed_off`, `signedOffBy`/`At`.
- Sign-off is blocked unless all three agree, or the differences are explained as reconciling items (uncleared cheques, deposits in transit).

## 4. Accounting (the part that can't be wrong)

**New system accounts**, seeded when the module is enabled, alongside the existing Client accounts (1260 receivable, 4520 income, 2165 deferred, output VAT). Final codes get picked to avoid clashes with existing seeds.

| Account | Type | Purpose |
|---|---|---|
| Client account bank (one per trust bank) | Asset, cashbook, flagged `clientMoney` | Bank account holding client money |
| Client money held | **Liability** | What the firm owes clients. Never income. |
| Disbursements recoverable | Asset | Office-paid disbursements awaiting recovery |
| Legal fees income | Income | Professional fees on fee notes |

**Postings:**

| Event | Debit | Credit |
|---|---|---|
| Client pays money into the client account | Client account bank | Client money held |
| Payment out to a third party from client money | Client money held | Client account bank |
| Disbursement paid from the office account | Disbursements recoverable | Office bank |
| Fee note posted | Receivable 1260 | Legal fees income + output VAT + disbursements recoverable |
| Fees taken from client money (`transfer_to_office`) | Client money held / Office bank | Client account bank / Receivable 1260 |
| Interest earned for the client | Client account bank | Client money held |

**What always has to be true** (each one becomes a test):
1. "Client money held" in the GL = the sum of all LegalTrustBalance rows = the sum of trust entries.
2. No client and matter balance ever goes below zero.
3. Client money never touches an income account. A `transfer_to_office` is the only route, and it needs a delivered (posted) fee note with an open balance at least as large as the transfer.
4. Client money cashbooks can't be picked for ordinary office receipts, vouchers or expenses. The existing pickers filter out `clientMoney` accounts, the same way landlord money and pass-through accounts are kept separate (`moneyOwnership.js`).
5. Trust receipts by M-Pesa or bank reuse the existing matching (`clientMpesaMatchService`, the bank collection IPNs). An incoming payment to a **client account paybill or bank account** is matched to a matter's trust ledger, not to a fee note.

## 5. Fee notes (built on ClientInvoice)

**Creating one**
1. Pick a matter and open "Bill this matter". It lists unbilled time, unbilled disbursements and the fixed or scale fee due.
2. The user ticks what to include, and can write items down or off with a reason.
3. That creates a **draft** ClientInvoice with `series: "FN"` and `legalMatter` set:
   - time is grouped per advocate, or by narrative (a setting);
   - disbursements go on their own lines, VAT-free unless marked otherwise;
   - each line carries `legalSource`.

**Approving and posting**
4. If approval is required, a user with `legalFeeNotes:approve` approves it, and it then posts through the **existing** posting service. Linked time and disbursements are marked `billed` in the same transaction.
5. eTIMS follows `etimsTiming`. `on_payment` means the existing eTIMS submission runs when the receipt clears it **[verify]**.

**Paying and reversing**
6. Payment comes either through a normal client receipt (reused, including withholding tax) or through a trust `transfer_to_office`.
7. Reversing a fee note sets its time and disbursements back to `unbilled`.
8. Interest on overdue fee notes reuses `lateInterestService` with the legal rate from LegalSettings.

## 6. Reminders and background jobs

All of these use the existing SMS service and `SmsLog`, so the "SMS sent" tag on lists works.

| Job | When | What |
|---|---|---|
| Daily diary digest | 06:00, firm setting | Each advocate gets today's entries (SMS + email). Partners also get all unclosed entries. |
| Day-before reminder | 17:00 | Advocate, plus the client when `notifyClient` is on. |
| Limitation warning | Daily | Matters with a limitation date within 90/30/7 days |
| Trust integrity check | Nightly | Invariant 1 recomputed. Any difference alerts admins. |

Each job is guarded against running twice, a known issue with the current billing cron.

## 7. Permissions (`accessMatrix.js`, moduleKey `legal`)

| Resource | Actions |
|---|---|
| `legalMatters` | view, create, update, close, delete |
| `legalConflicts` | view, run, override |
| `legalDiary` | view, create, update, close |
| `legalTime` | view, create, update, view_all (others' time), write_off |
| `legalDisbursements` | view, create, update, write_off |
| `legalFeeNotes` | view, create, approve, post, reverse |
| `legalTrust` | view, receive, pay, approve, transfer, reverse, reconcile |
| `legalReports` | view |
| `legalSettings` | manage |

Suggested role templates: Partner (all), Associate (no trust approve or reconcile, no settings), Court clerk (diary and matters view), Accounts (trust, fee notes, reports), Reception (conflict run, matter create as draft).

## 8. Screens (web)

**Dashboard**
- Today's diary, unclosed entries (red), unbilled WIP, overdue fee notes, trust balance total, limitations due.

**Matters**
- **List:** thin rows (number · title · client · advocate · next date).
- **Matter page tabs:** Overview, Diary, Time, Disbursements, Fee notes, Trust, Documents, Parties.
- **New matter wizard:** client, then parties, then the conflict check, then fees, then open.
- **Diary:** day, week and list views, with a "Record outcome" modal (outcome, next date, next kind).

**Time and billing**
- **Time:** a timer in the header (persists across pages), and a weekly timesheet.
- **Fee notes:** the Bill-this-matter screen and the approval queue. The list and print view reuse the client invoice ones with legal wording ("Fee Note").

**Trust and reports**
- **Trust:** client ledger list, receive, pay (with the approval queue), transfer to office, the monthly reconciliation, and the client trust statement PDF.
- **Reports:**
  - WIP;
  - aged fee notes;
  - realisation (recorded vs billed vs collected);
  - advocate productivity;
  - matters by stage;
  - trust ledger listing;
  - unclosed diary entries.
- **Settings:** one compact page (house rule).

Documents in Phase 1: upload and list per matter, reusing the existing upload storage. Templates come in Phase 2.

## 9. Mobile (Phase 1)

- Today and tomorrow's diary.
- Record outcome and next date (works on a poor connection: queue and retry).
- Timer and quick time entry.
- Matter lookup, with a document photo upload.

## Progress

- **Step 1 done (7 Dec 2026):**
  - module flag `legal`, permissions (server and browser, parity-tested), app tile, workspace and side menu;
  - `LegalSettings` and `/api/legal/settings`, the Legal dashboard and the settings page;
  - `Client.idNumber`, the demo-form option, and data-reset registration.
- **Decisions made during step 1:**
  - **Legal switches Contract Management on.** Enforced in `normalizeCompanyModules` on server and browser, because Legal runs on its clients, fee notes, receipts and eTIMS.
  - **System account seeding moved from step 1 to step 3.** Accounts are seeded into every company's chart. Seeding them before the trust postings exist would fix codes we can't easily change later.
- **Step 2 done (7 Dec 2026):**
  - `LegalMatter` and `LegalConflictCheck`, with fuzzy name matching in `services/nameMatch.js`. Matching ignores word order, titles and company suffixes, forgives one-letter typos and swapped letters, counts initials as half a word, and also matches exact ID numbers and KRA PINs.
  - Opening a matter claims one cleared conflict check. The check must name every party and be under 30 days old, and two matters can't share it. Adding new party names to a matter later needs a fresh check.
  - Screens:
    - the matters list, new/edit matter form (conflict check built in) and matter detail;
    - the conflict register and a stand-alone check, with override (reason required, logged as critical).
  - Client screens now sit inside the Legal workspace (`/legal/clients`). "New client" on the matter form comes back with the client filled in and the draft kept.
- **Decisions made during step 2:**
  - A **possible conflict** blocks opening just like a conflict. Someone with the override right must clear it with a reason.
  - Deleting a matter is only for one opened by mistake. Its number is never reused. Later steps add blockers once time, fee notes or client money exist.

## 10. Build order

Each step is usable and tested before the next starts.

1. **Foundations.** The legal module flag, permissions, app tile, empty dashboard, LegalSettings, the `Client.idNumber` field, and account seeding.
2. **Matters + conflict check.** Fuzzy matching gets its own unit tests: word order, titles, spelling.
3. **Trust ledger.** Receipts, payments with approvals, transfers between matters, opening balances, reversals, the balance guard, the nightly check, and the three-way reconciliation. Heaviest tests here.
4. **Diary and reminders.** Outcome discipline, clash check, digest jobs.
5. **Time and disbursements.** Including the timer.
6. **Fee notes.** WIP to ClientInvoice, approval, posting, eTIMS timing, the transfer-to-office link, interest.
7. **Reports and dashboard.**
8. **Mobile screens.**
9. **Website:**
   - a Milik Legal tile and product page, plus the pricing card ("Per advocate" wording held until pricing is decided);
   - a "Law firms" solution page;
   - a demo-form option.
   - Goes live only when a demo firm can be shown end to end. Advertising an app that can't be demoed costs trust with exactly these buyers.

## 11. Tests (vitest, `npx vitest run modules/legal`)

**Trust**
- Random sequences of 500 trust operations: no negative balance ever.
- Invariant 1 holds after each step.
- Two simultaneous payouts against one balance: exactly one succeeds.
- A reversal restores both the balance and the GL.
- Posting into a closed accounting period is blocked.
- A transfer to office without a posted fee note is refused.

**Conflict check**
- Same person caught with names reordered, a title added, or a typo.
- ID and KRA PIN exact match always flagged.
- Unrelated people with a shared surname are not flagged.

**Diary**
- A hearing can't close without a next date or "concluded".
- Unclosed entries are detected at the right time.
- The digest job is idempotent (can't send twice).

**Fee notes**
- VAT only on fees and VAT-able disbursements.
- Withholding tax on receipt.
- Time is marked billed or unbilled correctly on post and on reverse.
- Each eTIMS timing mode works.

**Closing a matter**
- Closure is blocked by WIP, by a trust balance, or by an open diary entry.

## 12. Open questions for the advocate interviews

1. When is the eTIMS invoice issued: on the fee note or on payment? (Q10)
2. The interest rate and grace period on fee notes. (Q11)
3. The exact rule before moving money to office. (Q16)
4. What the auditor needs for the Accountant's Certificate. (Q18)
5. How stakeholder money is handled. (Q19)
6. Which matter types and stages to ship as defaults.
