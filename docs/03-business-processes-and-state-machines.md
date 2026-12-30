# Business Processes, Domain Commands & State Machines (Phase 003)

> **System:** Multi-Firm Law Firm Management System & Legal Accounting ERP  
> **Phase Executed:** `P003` — Business Process & Domain Mapping (Sub-phases `003.1` – `003.4`)  
> **Baseline Reference:** [01-project-baseline.md](file:///c:/Users/inoce/Desktop/new%20project/docs/01-project-baseline.md)  
> **RTM & 44-Collection Map:** [02-requirement-traceability-matrix.md](file:///c:/Users/inoce/Desktop/new%20project/docs/02-requirement-traceability-matrix.md)  
> **Governance Tracker:** [phase-tracker.md](file:///c:/Users/inoce/Desktop/new%20project/docs/phase-tracker.md)  
> **Version / Date:** `v1.0` | `2026-12-29`  
> **Status:** `In Review` (Ready for Product Owner, Finance/CA, and Tech Lead review prior to Phase `P004`)

> [!IMPORTANT]
> **Execution Rule for All Commands Below**
> - Every private command resolves **`firmId`**, **`actorUserId`**, and **`roleTemplateId`** strictly from the verified server-side session — never from request payload/query (`TEN-02`).
> - All monetary, percentage, and multiplier math uses **`Decimal128`** / exact decimal arithmetic — zero JS `Number`/`double` math (`BILL-05`, `GL-02`).
> - Unresolved policy choices are **never guessed**; held behaviors explicitly reference their `Decision Hold` (`H-01`–`H-14`, `D-04`–`D-09`).

---

## Section A — Core Client-to-Cash Legal & Billing Chain (Sub-phase `003.1`)

### End-to-End Flow Overview

```mermaid
flowchart LR
  S1["Shared Discovery\n(Client & Case)"] --> S2["Client Profile &\nPrivate Project"]
  S2 --> S3["Daily Legal Ops\n(Hearing / Conf /\nDrafting / Internal)"]
  S3 --> S4["Billable Activity\nWrapper (1:1)"]
  S4 --> S5["Invoice Draft,\nGST/RCM & Finalize"]
  S5 --> S6["Client Receipt,\nTDS & Allocation"]
  S6 --> S7["Journals, Ledgers\n& Dual P&L"]
```

### A.1 Shared Client & Case Discovery / Creation

| Step / Command | Actor(s) | Inputs & Preconditions | Collections Read / Written | ACID Tx? | Idempotency Key? | Side Effects & Audit | Req IDs |
|---|---|---|---|---|---|---|---|
| `sharedClient.search` | SA, FA, User, Staff | Query string / phone / email / city. Auth active session. | **R:** `shared_clients` | No | No | Filters strictly `{ status: "active", $or: [{ sharingConsent: true }, { sharingConsent: false, privateOwnerFirmId: session.firmId }] }`. Zero count/exists leak for other firms' opt-out records (`H-04` / `D-03`). | `SDIR-03`, `SDIR-04`, `SDIR-05` |
| `sharedClient.create` | SA, FA, User, Staff | Basic identity only (`clientName`, `clientType`, phones/emails/addresses/contacts, `sharingConsent` default `true`). No GSTIN/PAN/billing overrides. | **R:** `shared_clients` (dup check), `sequence_counters` · **W:** `shared_clients`, `audit_events` | **Yes** (code alloc + insert + audit) | Recommended | Soft duplicate warning on normalized phone / email / name+city (**never hard-blocks**). Allocates global `SC-0001` code. When `sharingConsent=false`, sets `privateOwnerFirmId = session.firmId`. | `SDIR-03`, `SDIR-04`, `SDIR-05` |
| `sharedCase.search` | SA, FA, User, Staff | Forum, Bench, Sub-Case Type, Diary/Case No., Year, CNR, Cause Title. | **R:** `shared_cases`, `case_search_aliases`, `global_reference_masters` | No | No | Strictly **excludes** `isRestricted: true` from Global Shared Search (`C22-01`). Direct fetch permits `creatorFirmId` or `authorizedFirmIds` only (`H-05`). | `CASE-01`, `CASE-03`, `CASE-04` |
| `sharedCase.create` | SA, FA, User, Staff | Public metadata only; `caseNumber`/`caseYear` nullable (pre-filing); optional `currentJudgeId`, `isRestricted` (default `false`), parties, FIR/AY. | **R:** `global_reference_masters`, `shared_cases` · **W:** `shared_cases`, `case_search_aliases`, `audit_events` | **Yes** | Recommended | Hard dup match key: `Forum + Bench + SubCaseType + Filing/DiaryNo + DiaryYear` + `CNR` where available (`C16-03`). Absent Diary No. → soft Cause Title/Parties warning (**allow save**). Never discloses unauthorized `isRestricted` matches. | `CASE-01`–`CASE-04` |
| `sharedChange.submit` | Firm Admin | `targetType` (`sharedClient \| sharedCase \| globalReference`), `targetId`, allowlisted `proposedPatch`, `reason`. | **R:** target collection · **W:** `shared_change_requests`, `audit_events` | No | No | Unapproved values stay invisible globally (`RC-07`). Blocks patch paths touching private `client_profiles` overrides or financial fields. | `SDIR-02`, `SDIR-06` |
| `sharedChange.decide` | Super Admin | `requestId`, `decision` (`approved \| rejected`), `reviewComment`. | **R:** `shared_change_requests` · **W:** target (`shared_clients`/`shared_cases`/`global_reference_masters`), `shared_change_requests`, `notifications`, `audit_events` | **Yes** | **Yes** | Approved edits update canonical record **without** touching `client_profiles` field-wise overrides (`L-09`) or historic snapshots. Writes old/new audit trail (no IP/device). | `SDIR-02`, `SDIR-06`, `RPT-04` |
| `sharedRecord.merge` | Super Admin | `entityType`, `sourceId`, `targetId` (`sourceId !== targetId`), `reason`. | **R/W:** `shared_clients`/`shared_cases`, `client_profiles`/`projects`/`case_related_links`, `shared_merge_history`, `audit_events` | **Yes** (batched/resumable for large fan-out) | **Yes** | Marks source `status="merged"`, sets `mergedIntoId=targetId`; repoints firm links; preserves old ID redirect & `repointedLinkCounts`. Never hard-deletes source. | `SDIR-07`, `AUDIT-02` |
| `sharedRecord.archive` | Super Admin | `entityType`, `targetId`, `reason`. | **W:** `shared_clients`/`shared_cases`, `audit_events` | **Yes** | No | Soft-archives (`status="archived"`). All existing firm-private `client_profiles` & `projects` links stay intact. | `SDIR-07`, `AUDIT-02` |

### A.2 Private Client Profile, Project Onboarding & Locked `linkType` Enum

| Step / Command | Actor(s) | Inputs & Preconditions | Collections Read / Written | ACID Tx? | Idempotency Key? | Side Effects & Audit | Req IDs |
|---|---|---|---|---|---|---|---|
| `clientProfile.create` | FA, Auth. User | Visible `sharedClientId`, optional overrides (`billingNameOverride`, `billingAddressOverride`, `gstin`, `pan`, `notes`). | **R:** `shared_clients`, `sequence_counters` · **W:** `client_profiles`, `audit_events` | **Yes** | Recommended | Verifies `sharedClientId` visibility; generates firm-private `FA-CL-001` code (`C16-01`); unique `{firmId, sharedClientId}` & `{firmId, internalClientCode}`. PAN/GSTIN encrypted & masked. | `PROJ-01`, `SDIR-04` |
| `project.create` | FA | Visible `sharedCaseId`, `projectTitle`, `openingDate`, `representingPartyRole`, `projectClients[]` (≥1, **exact 1 `isPrimary:true`**), optional `projectCounsels[]`, `assignments[]`. | **R:** `shared_cases`, `client_profiles`, `counsel_profiles`, `sequence_counters` · **W:** `projects`, `project_clients`, `project_counsels`, `project_assignments`, `audit_events` | **Yes** | **Yes** | Allocates firm FY `fileNumber` atomically (never reused). Verifies every client/counsel/user shares `session.firmId`. Stores `shareType`/`sharePercent`/`shareAmount` mutually exclusively (`H-01` / `D-01`). | `TEN-04`, `PROJ-05`–`PROJ-07`, `AUTH-05` |
| `sharedCase.promotePreFiling` | FA, Auth. User (via CR) / SA | Adds formal `caseNumber` & `caseYear` to pre-filing `shared_cases` record. | **W:** `shared_cases` (or CR), `case_search_aliases`, `audit_events` | **Yes** | No | Linked firm `projects._id` and `fileNumber` remain completely unchanged (`Q22`). | `CASE-02`, `PROJ-05` |
| `projectAssignment.update` | FA | `projectId`, `userId`, `assignmentRole`, assign/unassign action. | **R:** `projects`, `users`, `project_assignments` · **W:** `project_assignments`, `audit_events` | **Yes** | No | Closes prior active row via `unassignedAt` rather than deleting; enforces max 1 active row per `(firmId, projectId, userId)`. | `AUTH-05` |
| `relatedLink.create` | FA, Auth. User (proj) / SA, FA, User, Staff (case add) | `fromId`, `toId`, `linkType` (canonical enum below), optional `notes` / external `sharedCaseId` (for `project_related_links`). | **R/W:** `case_related_links` (public) **OR** `project_related_links` (private), `audit_events` | **Yes** (cycle check + insert) | No | Validates both endpoints visible (and same `firmId` for private links); rejects self-link & duplicate directed edge; runs ancestor DAG check on hierarchical parent links. | `CASE-05`, `PROJ-08` |

#### Locked Canonical `linkType` Enum (`case_related_links` & `project_related_links`)

Synced with [02-requirement-traceability-matrix.md](file:///c:/Users/inoce/Desktop/new%20project/docs/02-requirement-traceability-matrix.md) under the **Pre-P012 Schema & Guardrail Lock Addendum (`2026-12-30`)**, **both** collections share one canonical 12-value `linkType` contract with strict separation between **public** (`case_related_links`) and **firm-private** (`project_related_links`) graphs:

| Category | Canonical `linkType` Values | Graph Rule | Allowed Scope |
|---|---|---|---|
| **Hierarchical Parent / Appeal Chain** *(strict DAG — acyclic)* | `appealOf`, `arisingOutOf`, `transferredFrom` | **No self-link; no duplicate directed edge; cycle strictly forbidden** (service-layer BFS/DFS ancestor traversal inside ACID tx). | Public (`case_related_links`) & Private (`project_related_links`) |
| **Peer / Non-Hierarchical Related Matter** | `crossAppeal`, `connected`, `tagged`, `clubbed`, `crossFir`, `bail`, `execution`, `transferPetition`, `relatedProceedings` | **No self-link; no duplicate directed edge.** Bidirectional/peer links permitted (e.g., two cross-appeals from one order, clubbed/tagged matters, cross-FIRs). | Public (`case_related_links`) & Private (`project_related_links`) |

- **`project_related_links` Endpoint Rule:** Carries optional `toProjectId` (`ObjectId`, same `firmId`) **and** optional `toSharedCaseId` (`ObjectId`, visibility verified) — **at least one of the two is required**.
- *(Unification note: Pre-P012 Addendum locks `appealOf` and `tagged`, superseding earlier `appeal`/`taggedWith` shorthand.)*

### A.3 Daily Legal Activities (Strictly Firm-Private & Assigned-Project Scoped)

| Step / Command | Actor(s) | Inputs & Preconditions | Collections Read / Written | ACID Tx? | Idempotency Key? | Side Effects & Audit | Req IDs |
|---|---|---|---|---|---|---|---|
| `courtTx.create` | FA, Assigned User/Staff | `projectId`, `hearingDate`, `courtNumber`, optional single `judgeId`, `appearances[]` (`{ counselProfileId, feeHead: "appearance" \| "longArgument" }`), `internalSynopsis`, `clientSynopsis`, optional `nextHearingDate`. **Strictly rejects** `itemNo`, `benchType`, `stage`, `hearingOutcome`, `hearingTime` (`RC-02`). | **R:** `projects`, `global_reference_masters`, `project_counsels`, `counsel_fee_versions` · **W:** `court_transactions`, `billable_activities` (per eligible counsel appearance), `audit_events` | **Yes** | Recommended | Validates `judgeId` mapped to Forum/Bench (`C16-02`); stores label snapshot; creates **separate** fee/billable entry per appearing counsel using `hearingDate` (no daily cap); `nextHearingDate` feeds indexed Upcoming Hearings & grouped Cause List (`RC-04`). `clientSynopsis` starts `draft`. | `COURT-01`–`COURT-05`, `PROJ-04` |
| `clientSynopsis.submit/approve` | Assigned User/Staff (submit), FA/Approver (approve) | `courtTxId`, action. | **W:** `court_transactions`, `audit_events` | No | No | Enforces `draft -> pendingApproval -> approved` (`D-06`); unapproved text blocked from Client Shareable outputs; creator cannot self-approve. | `COURT-03` |
| `conference.create` | FA, Assigned User/Staff | `projectId`, `conferenceDate`, `startTime`, `endTime` (derives `durationMinutes`), `mode` (`chamber \| court \| online \| phone \| other`), `placeOrLink`, `clientAttended`, `clientProfileIds[]`, `counselProfileIds[]`, `internalSynopsis`, `clientSynopsis`, `followUpAction`, `followUpDate`. | **R:** `projects`, `project_counsels`, `project_clients`, `counsel_fee_versions` · **W:** `conferences`, `billable_activities` (per fee-eligible counsel), `audit_events` | **Yes** | Recommended | Verifies attending counsels/clients belong to project & `firmId`; resolves Conference W.E.F. rate per counsel at `conferenceDate`. | `COURT-06`, `PROJ-04` |
| `drafting.create/transition` | FA, Assigned User/Staff | `projectId`, `documentTitle`, `documentType` (`petition..other`), `workType` (`drafting \| settling`), `assignedCounselProfileId`, `assignedDate`, `dueDate`, `completionDate`, `filedDate`, `workTypeMultiplier` (`1 \| 2 \| 3`), target `status`. | **R:** `projects`, `project_counsels`, `counsel_fee_versions` · **W:** `drafting_activities`, `billable_activities` (on `finalized`), `audit_events` | **Yes** (on `finalized`) | Recommended | `finalized` **requires `completionDate`** (`C22-02`) — never substitutes `assignedDate`/`filedDate`/`createdAt`. Freezes immutable `feeSnapshot` = base × multiplier (subject to `H-06`). `cancelled` requires reason. | `DRAFT-01`–`DRAFT-04` |
| `internalActivity.create` | FA, Assigned User/Staff | `projectId` (**required** — `OOS-12`), `activityDate`, `activityTime`, `activityType`, `attendeeUserIds[]`, `attendeeCounselIds[]`, `summary`. | **R:** `projects`, `users`, `counsel_profiles` · **W:** `internal_activities`, `audit_events` | No | No | Firm-private work log; **never** creates a `billable_activities` row automatically. | `COURT-07` |

### A.4 Billable Activity Wrapper (`billable_activities`)

- **Command:** `billableActivity.createFromSource` (invoked internally inside source finalization or expense approval/entry tx).
- **Actor:** System / Firm Admin (on approved manual override).
- **Collections:** **R:** source activity, `counsel_fee_versions` · **W:** `billable_activities`, `audit_events` (**ACID Tx:** Yes · **Idempotency:** Unique index `{ firmId: 1, sourceType: 1, sourceId: 1 }` guarantees 1 wrapper per indivisible source activity).
- **Separation Invariant (`L-03`):**
  - `counselPayableAmount`: derived strictly from immutable W.E.F. fee snapshot (`0` for reimbursable expenses).
  - `billableAmount` (`clientBillableAmount`): defaults to `counselPayableAmount` (or `expenseAmount` for `isBillable=true` expenses); authorized user may override **only** client-billable amount at invoice drafting without touching `counselPayableAmount` or the counsel fee snapshot.
- **Non-Billable Exclusion:** Non-billable project expenses (`isBillable: false`), `internal_activities`, unapproved expenses (`expenseRequiresApproval=true` & `approvalStatus !== "approved"`), and `cancelled` drafting items **cannot** enter the unbilled client picker (`H-08`).

### A.5 Invoice Lifecycle (`invoices`)

| Step / Command | Actor(s) | Inputs & Preconditions | Collections Read / Written | ACID Tx? | Idempotency Key? | Side Effects & Audit | Req IDs |
|---|---|---|---|---|---|---|---|
| `invoice.createDraft` | FA, Auth. User | Exactly **1 `projectId`** (`L-01`), **1 `billToClientProfileId`** (`L-02`, member of `project_clients`), selected unbilled `activityIds[]` (individual or date-range picker), optional invoice-level share override. | **R:** `projects`, `project_clients`, `billable_activities`, `firm_settings` · **W:** `invoices`, `billable_activities` (`status="reserved"`, `reservedByInvoiceId`), `audit_events` | **Yes** | **Yes** | Enforces **no partial activity split** (`H-01` / `D-01` safe baseline: indivisible activity assigned wholly to 1 invoice). Copies `shareSnapshot` from `project_clients` (or override) without altering prior invoices. Computes preview totals in `Decimal128`. | `BILL-01`–`BILL-05` |
| `invoice.calculateTotals` | System (pure engine) | Draft lines, GST master (`SAC`, rate, intra/inter-state, `exempt`, `isReverseCharge`). | **R:** `invoices`, tax master/settings | No | No | `taxableSubtotal` + forward GST (`CGST+SGST` or `IGST`); **RCM tax excluded** from `invoiceTotal` with mandatory note `"Tax Payable under Reverse Charge"` (`C22-03`); nearest-rupee **half-up** `roundOff` line (`H-02`, `H-03`). Zero JS float. | `BILL-04`, `BILL-05` |
| `invoice.submitForApproval` | FA, Auth. User | Draft invoice; checks `firm_settings.approvalFlags.invoiceFinalizationRequiresApproval` (default `true`, `C22-05`). | **W:** `invoices` (`pendingApproval`), `approvals` (`pending`), `notifications`, `audit_events` | **Yes** | **Yes** | Creator cannot self-approve (`L-11`). When flag OFF, skips directly to `invoice.finalize`. | `AUTH-08`, `BILL-06` |
| `invoice.finalize` | Approver (`≠ creator`) or FA (if flag OFF) | `invoiceId`, `idempotencyKey`. | **R:** `invoices`, `billable_activities`, `approvals`, `sequence_counters`, `chart_of_accounts` · **W:** `invoices` (`finalized`), `billable_activities` (`status="invoiced"`, `lockedByInvoiceId`), `approvals` (`approved`), `sequence_counters`, `journal_entries`, `idempotency_records`, `audit_events` | **Yes** (atomic) | **Yes** (mandatory) | Revalidates all `activityIds` still reserved by **this** invoice; allocates permanent FY `invoiceNumber`; freezes bill-to/share/tax/line snapshots; posts balanced accrual journal (Dr Trade Receivables / Cr Legal Fees Revenue + Cr GST Output Payable + Dr/Cr Round Off; RCM liability per CA-approved `H-02`). Queues async Invoice PDF post-commit (`OOS-17`: logo/header + T&C only). | `BILL-06`, `BILL-08`, `GL-02`, `GL-03` |

### A.6 Client Receipt, TDS & Multi-Invoice Allocation

| Step / Command | Actor(s) | Inputs & Preconditions | Collections Read / Written | ACID Tx? | Idempotency Key? | Side Effects & Audit | Req IDs |
|---|---|---|---|---|---|---|---|
| `clientPayment.post` | FA, Auth. User/Staff (`Payment Receive`) | 1 `payerClientProfileId` (must match every invoice's `billToClientProfileId` — `D-04`), `paymentDate`, `paymentMode`, `transactionReference`, `grossReceived`, `tdsReceivable`, `netCashReceived`, `allocations[]` (`invoiceId`, `grossApplied`, `tdsApplied`, `netCashApplied`). | **R:** `invoices`, `credit_notes`, `client_payment_allocations`, `refund_reversals`, `sequence_counters`, `chart_of_accounts` · **W:** `client_payments` (`posted`), `client_payment_allocations`, `invoices` (`partPaid`/`paid`), `sequence_counters`, `journal_entries`, `idempotency_records`, `audit_events` | **Yes** (atomic) | **Yes** (mandatory) | Validates exact `Decimal128` equations: `Gross = TDS + Net` at header **and** every allocation (`L-05`, `H-07`); `sum(allocations) === header` on all 3 totals; **zero unallocated remainder / zero overpayment** (`L-04`, `OOS-14`); recomputes remaining invoice balance inside tx to block races. Allocates permanent FY `receiptNumber`. Posts balanced journal (Dr Bank/Cash `net` + Dr TDS Receivable `tds` / Cr Trade Receivables `gross`). Generates async receipt PDF. | `PAY-01`–`PAY-03`, `GL-02`, `GL-03` |

### A.7 Ledgers & Dual P&L Derivation

- **Dynamic Opening Balance (`RC-05`, `OOS-10`):** Pure read aggregation on `journal_entries.lines` (`firmId` + account/client/counsel/project dimension):
  - `openingBalance = sum(debit - credit)` (or normal-balance sign) for all `status="posted"` lines with `postingDate < fromDate`.
  - `periodRows` = lines with `fromDate <= postingDate <= toDate`, sorted deterministically `(postingDate, journalNumber, lineIndex)` with running balance.
  - `closingBalance = openingBalance + sum(periodMovements)`.
- **Client / Counsel / Project Ledgers (`GL-05`):** Enforce tenant + project assignment + field permissions on every row and click-to-drill-down link to source record & `journal_entries`.
- **Dual P&L Separation (`GL-06`):**
  - **Accrual P&L:** Finalized `invoices` taxable subtotal (excl. GST) − posted `credit_notes` taxable portion − recognized counsel fee accruals (`counselPayableAmount` snapshots) − eligible project expenses (incl. non-billable; if `expenseRequiresApproval=true`, `approved` only per `H-08`).
  - **Cash P&L:** Actual `netCashReceived` from posted `client_payment_allocations` (less cash refunds) − actual `netPaid` from posted `counsel_payments` (less reversals) − `paid` project expenses (`paidAmount = expenseAmount`). **TDS Receivable** and **TDS Payable** appear on separate disclosure lines, never inflated into cash.

---

## Section B — Separate Counsel Fee Engine & Payout Chain (Sub-phase `003.2`)

> Counsel liability is **strictly decoupled** from client invoicing (`L-03`). A firm owes Counsel fees even before (or without) invoicing a client.

### B.1 Counsel Master & W.E.F. Fee Versioning

- **Counsel Registry (`counsel_profiles`):** Firm-private only (`firmId`). 6 canonical types (`senior | AOR | retainer | external | inHouse | junior`). Strictly **excludes** Bank Details, PAN, and Bar Council Enrollment No. (`OOS-18`).
- **Effective-Dated Fee Versions (`counsel_fee_versions`):** Complete fee structure per W.E.F. effective date across **exactly 6 locked heads** (`OOS-19`):
  1. `appearance` (Normal)
  2. `longArgument` (Appearance — Long Argument)
  3. `drafting` (single head covering both `Drafting` & `Settling` work-type tags)
  4. `conference`
  5. `clerkage` (fixed ₹ `Decimal128` amount, never `%`)
  6. `miscellaneous` (manual custom description + `Decimal128` amount per entry)
- **3 Scopes:** `project` (specific `projectId`), `forum` (specific `forumId`), `base` (counsel default). Deterministic `scopeKey` (`BASE`, `FORUM:<id>`, `PROJECT:<id>`) + transaction interval check prevent overlapping effective ranges (`[effectiveFrom, effectiveTo)`). Editing rates creates a **new** version — never overwrites historical versions.

### B.2 Deterministic W.E.F. Fee Resolver & Immutable Snapshot

```text
Inputs: (firmId, counselProfileId, projectId, forumId, feeHead, activityDate, workTypeMultiplier=1)
1. Validate counselProfileId belongs to firmId and (where applicable) project_counsels links counsel to project.
2. Search approved counsel_fee_versions where effectiveFrom <= activityDate < (effectiveTo ?? +∞):
   Priority 1: scopeType = "project", scopeId = projectId
   Priority 2: scopeType = "forum",   scopeId = forumId
   Priority 3: scopeType = "base",    scopeId = null
   (No match -> reject with explicit FEE_VERSION_NOT_FOUND error; never assume ₹0.)
3. Determine Activity Date:
   - Court Hearing  -> hearingDate (separate entry per appearing counsel; NO daily cap)
   - Conference     -> conferenceDate (separate entry per attending counsel)
   - Drafting       -> completionDate (C22-02; NEVER assignedDate, filedDate, or createdAt)
4. Compute exact Decimal128:
   counselPayableAmount = (feeHead === "drafting") ? baseRate * workTypeMultiplier : baseRate
5. Persist immutable feeSnapshot on activity + billable_activities:
   { feeVersionId, scopeType, feeHead, activityDate, baseRate, multiplier,
     resolvedAmount, isOverridden, overriddenAmount?, overrideReason?, approvalId? }
```

- **Snapshot Freeze (`H-06`):** Once saved/finalized (or billed), future W.E.F. versions **never** retroactively recalculate historic activity snapshots.

### B.3 Counsel Fee Override & Single-Level Approval

- **Command:** `counselFee.requestOverride` / `counselFee.decideOverride`
- **Rules:** Authorized Admin/User may override, discount, or set fee to `₹0` (e.g., adjourned/pass-over) **only** with mandatory `overrideReason`. Preserves both `resolvedAmount` (original) and `overriddenAmount` (final). When `counselFeeOverrideRequiresApproval=true` (default ON, `C22-05`), routes through `approvals` (`requestedBy !== decidedBy`). Blocked once finalized into locked accounting period (`H-09`).

### B.4 Counsel Payable Accrual, Installment Payouts & TDS

| Step / Command | Actor(s) | Inputs & Preconditions | Collections Read / Written | ACID Tx? | Idempotency Key? | Side Effects & Audit | Req IDs |
|---|---|---|---|---|---|---|---|
| `counselPayable.accrue` | System | Finalized fee-bearing activity (`feeSnapshot` frozen). | **R:** `billable_activities`, `chart_of_accounts` · **W:** `journal_entries`, `audit_events` | **Yes** | **Yes** | Posts accrual journal: Dr Counsel Fees Expense (`5000`) / Cr Trade Payables – Counsel (`2000`) tagged with `projectId` & `counselProfileId`. Independent of client invoice status. | `PAY-05`, `GL-03` |
| `counselPayment.post` | FA, Auth. User (**Staff BLOCKED** — `RBAC-005`) | Exactly **1 `counselProfileId` + 1 `projectId`**, `paymentDate`, `grossPayable`, `tdsPayable`, `netPaid`, `paymentMode`, `transactionReference`, optional `installmentNo`. | **R:** `billable_activities`, `counsel_payments`, `refund_reversals`, `financial_adjustments`, `sequence_counters`, `chart_of_accounts` · **W:** `counsel_payments` (`posted`), `sequence_counters`, `journal_entries`, `idempotency_records`, `audit_events` | **Yes** (atomic) | **Yes** (mandatory) | Validates `Gross = TDS + Net` (`L-05`, `H-07`) and `grossPayable <= remainingCounselPayable(counselId, projectId)`. Supports multiple installments over time (each payout is a separate immutable doc). Posts balanced journal: Dr Trade Payables – Counsel (`gross`) / Cr Bank/Cash (`net`) + Cr TDS Payable (`tds`). | `PAY-05`, `PAY-06`, `GL-02`, `GL-03` |

---

## Section C — Expenses, Documents, Approvals, Credit Notes & Immutable Reversals (Sub-phase `003.3`)

### C.1 Expense Lifecycle & Single-Payment Settlement (`expenses`)

| Step / Command | Actor(s) | Inputs & Preconditions | Collections Read / Written | ACID Tx? | Idempotency Key? | Side Effects & Audit | Req IDs |
|---|---|---|---|---|---|---|---|
| `expense.create` | FA, Assigned User/Staff | `projectId` (**required** — `OOS-12`), `expenseDate`, `category` (7 defaults or firm custom), `description`, direct total `expenseAmount` (`Decimal128 > 0`), `isBillable`, `isDirectProjectCost`, optional `paymentStatus` (default `unpaid`), optional document attachment. Rejects `paidBy`, `vendorName`, `reimbursementStatus`, `qty`, `unitRate` (`RC-03`). | **R:** `projects`, `firm_settings` · **W:** `expenses`, optional `approvals`, optional `billable_activities` (if `isBillable` & approved/`notRequired`), `journal_entries` (if `paid` or accrual policy per `H-08`), `audit_events` | **Yes** | Recommended | `unpaid` ⇒ `paidAmount = 0`; `paid` ⇒ **`paidAmount = expenseAmount`** + `paymentDate` + `paymentMode` required (**zero partial/installment**, `L-06`). If `expenseRequiresApproval=false` (`RC-01`, default), `approvalStatus="notRequired"`; if `true`, `approvalStatus="pending"` (excluded from P&L until `approved`). | `EXP-01`–`EXP-04`, `GL-03` |
| `expense.markPaid` | FA, Auth. User/Staff | `expenseId`, `paymentDate`, `paymentMode`, optional `paymentReference`. | **R:** `expenses`, `chart_of_accounts` · **W:** `expenses` (`paid`, `paidAmount=expenseAmount`), `journal_entries`, `idempotency_records`, `audit_events` | **Yes** | **Yes** | Atomic single-settlement transition (`unpaid -> paid`). Rejects partial amounts (`FIN-010`) and already-paid retries. Posts Cash expense journal (Dr Project Direct Expenses / Cr Bank/Cash, avoiding double-counting if accrual-posted earlier per `H-08`). | `EXP-03`, `GL-03` |

### C.2 Central Polymorphic Documents & Versioning (`documents`, `document_versions`)

1. **Validate & Scan (`DOC-01`):** Allowlist `PDF`, `JPG/PNG`, `DOCX`; sanitize filename; enforce size limit; verify `ownerType` (10 allowed types) exists and belongs to `session.firmId` (or allowed `sharedCase` scope); run malware scan hook (`quarantined -> active`).
2. **Private Object Storage Write (`DOC-02`):** Write bytes to private S3/MinIO bucket under random opaque `storageKey`; compute `checksumSha256` — **zero binary bytes in MongoDB, zero public URLs**.
3. **Atomic Metadata + Version Commit (`DOC-03`):** Inside MongoDB transaction, insert `document_versions` (`versionNo = prev + 1`, immutable `storageKey`, checksum, size, MIME, actor) and atomically update `documents.currentVersionId`. Failed upload leaves prior version intact.
4. **Visibility Toggle (`DOC-04`):** Authorized user toggles `internalOnly <-> clientShareable`; writes `audit_events` (old vs. new). Manual download/print/share only — **no** external portal (`OOS-01`).
5. **Authorized Download:** Re-checks `firmId`, `project_assignments`, owner permissions, and `Documents` permission **before** minting short-lived signed download URL.

### C.3 Single-Level Approval Engine (`approvals`)

- **5 Configurable Firm Flags (`C22-05`):**
  1. `expenseRequiresApproval`: default **`false`** (OFF)
  2. `counselFeeOverrideRequiresApproval`: default **`true`** (ON)
  3. `invoiceFinalizationRequiresApproval`: default **`true`** (ON)
  4. `financialAdjustmentRequiresApproval`: default **`true`** (ON)
  5. `creditNoteRequiresApproval`: default **`true`** (ON)
- **Rules (`L-11`, `L-08`):** Single-level only. Partial unique index ensures at most **one** `pending` approval per `(firmId, targetType, targetId)`. Hard guard: **`decidedBy !== requestedBy`**. Creator may edit own submitted entry until approved or invoice-locked (even when general `Edit` is OFF); editing resets/refreshes snapshot where permitted and appends to `approvals.history[]`. Decision notifies requester in-app (`RPT-04`).

### C.4 Credit Notes (`credit_notes`)

- **Command:** `creditNote.createDraft` → `creditNote.approve` (default ON, `≠ creator`) → `creditNote.post`
- **Invariants:** Linked to single finalized `invoices` document (`projectId`, `clientProfileId` copied from invoice); supports full, partial, or multiple credit notes (even on paid invoices). `creditAmount > 0` and `<= remainingCreditableBalance`. Tax reversal uses **original invoice tax snapshot** (never current tax master). Allocates separate FY `creditNoteNumber` (`D-08`). Posts balanced reversal journal (Dr Revenue / Tax Reversal / Cr Trade Receivables) without mutating the original invoice. Cash refund, if owed, uses a separate `refund_reversals` record.

### C.5 Immutable Cancellations, Refunds, Reversals & Financial Adjustments

| Operation | Original Record Effect | New Linked Record Created | Guards & Side Effects |
|---|---|---|---|
| **Draft Invoice Cancel** | Draft marked `cancelled` (number reserved only if already exposed). | Audit event. | Releases `billable_activities` from `reserved` → `unbilled` atomically. |
| **Finalized Invoice Cancel** | Original stays immutable (`status="cancelled"`, `cancelledAt`, `cancelReason`; **number permanently reserved**). | `refund_reversals` (`transactionType="cancellation"`) + linked reversal `journal_entries`. | Blocked (`409`) if active unreversed `client_payment_allocations` or posted `credit_notes` exist. Releases eligible `billable_activities` back to `unbilled` **once**. |
| **Client Receipt Refund / Reversal** | Original `client_payments` & `client_payment_allocations` unchanged (derived status updates `partiallyRefunded` / `refunded` / `reversed`). | `refund_reversals` (`refund \| reversal`, `originalAllocationId?`, `amount`, `tdsAdjustment`) + linked reversal `journal_entries`. | `amount <= remainingRefundable/Reversible`. Reopens invoice due via derived balance calculation. Mandatory `idempotencyKey`. |
| **Counsel Payout Reversal** | Original `counsel_payments` immutable (status cache `reversed`). | `refund_reversals` (`originalType="counselPayment"`) + linked reversal `journal_entries`. | Restores remaining counsel payable on `Counsel + Project`. |
| **Financial Adjustment** | Target record untouched. | `financial_adjustments` (`debit \| credit \| writeOff \| reclassification \| roundOffCorrection`, `amount > 0`, mandatory `reason`) + `approvals` (default ON) + balanced `journal_entries`. | Closed-period check (`H-09`). Cannot be used to disguise a payment reversal. |

---

## Section D — Complete Entity State-Machine Reference Table (9/9 Entities)

### 1. `platform_firms` (Reconciled: `pending | active | suspended | archived`)

| Current State | Trigger / Command | Allowed Next State(s) | Mandatory Guards & Invariants | Side Effects |
|---|---|---|---|---|
| *(new)* | `firm.create` | `pending` | Super Admin only; unique `firmCode` & `shortCode` | Creates `firm_settings` defaults & initial Firm Admin invite |
| `pending` | `firm.activate` | `active` | Onboarding checklist ready; `firmCode` becomes immutable | Sets `onboardedAt`; enables firm login |
| `active` | `firm.suspend` | `suspended` | Super Admin + mandatory reason | Blocks new/active firm auth; shared records remain intact |
| `suspended` | `firm.reactivate` | `active` | Super Admin | Re-enables firm access; private data preserved |
| `active` / `suspended` | `firm.archive` | `archived` | Super Admin + reason; no hard-delete (`H-10`) | Sets `archivedAt`; locks private data read-only/archived; shared links intact |

### 2. `projects` (11 Locked Statuses)

| Current State | Trigger / Command | Allowed Next State(s) | Mandatory Guards & Invariants | Side Effects |
|---|---|---|---|---|
| *(new)* | `project.create` | `draft` | Valid `sharedCaseId`, ≥1 client & exact 1 `isPrimary:true` | Allocates permanent FY `fileNumber` |
| `draft` | `project.activate` | `active`, `onHold`, `archived` | Min metadata + primary client present | Appears in active-case KPIs |
| `active` | `project.updateStatus` | `pending`, `stayed`, `onHold`, `disposed`, `withdrawn`, `settled`, `transferred` | Authorized actor; `disposalDate` + `disposalOutcome` required for `disposed` | Audited status change; never affects other firms on same `sharedCaseId` |
| `pending` | `project.updateStatus` | `active`, `stayed`, `onHold`, `disposed` | Firm-internal status | Audited |
| `stayed` | `project.updateStatus` | `active`, `disposed`, `withdrawn` | Stay not inferred automatically from hearing | Audited |
| `onHold` | `project.updateStatus` | `active`, `closed` | Reason required | Audited |
| `disposed` | `project.close/archive` | `closed`, `archived` | `disposalDate` & `disposalOutcome` retained | Excluded from active upcoming hearings |
| `withdrawn` / `settled` / `transferred` | `project.close/archive` | `closed`, `archived` | Final status audited | Retained in historical reports |
| `closed` | `project.archive` | `archived` | Read-only except permitted financial corrections | Soft-archived; linked invoices/ledgers remain queryable |

### 3. `court_transactions.clientSynopsisStatus`

| Current State | Trigger / Command | Allowed Next State(s) | Mandatory Guards & Invariants | Side Effects |
|---|---|---|---|---|
| *(new)* | `courtTx.create` | `draft` | Assigned project & permitted actor | Excluded from Client Shareable exports |
| `draft` | `clientSynopsis.submit` | `pendingApproval` | Non-empty `clientSynopsis` (`D-06`) | Queued for review; editable by creator until approved |
| `pendingApproval` | `clientSynopsis.approve` | `approved` | Authorized approver (`≠ creator`) | Eligible for manual Client Shareable print/download; audited |
| `pendingApproval` | `clientSynopsis.return` | `draft` | Reason mandatory | Creator notified to revise |
| `approved` | `clientSynopsis.revise` | `draft` *(new revision)* | Authorized user + reason; prior approved snapshot audited | Re-enters approval before re-sharing |

### 4. `drafting_activities`

| Current State | Trigger / Command | Allowed Next State(s) | Mandatory Guards & Invariants | Side Effects |
|---|---|---|---|---|
| *(new)* | `drafting.create` | `assigned` | `assignedDate`, `documentTitle`, `projectId`, `workType` | Appears in drafting task list |
| `assigned` | `drafting.start` | `inProgress`, `cancelled` | Assigned actor | — |
| `inProgress` | `drafting.sendForSettling` | `forSettling`, `finalized`, `cancelled` | Increments `revisionCount` on settling; `completionDate` required if finalizing | Versioned doc links attached |
| `forSettling` | `drafting.finalize` / `return` | `finalized`, `inProgress`, `cancelled` | `completionDate` mandatory (`C22-02`) | Freezes immutable `feeSnapshot` (`1x/2x/3x`); creates `billable_activities` |
| `finalized` | `drafting.file` | `filed` | `filedDate` required (does **not** re-run W.E.F. lookup) | Updates filing reference; fee snapshot stays frozen |
| *(any non-billed)* | `drafting.cancel` | `cancelled` | Mandatory reason; blocked if `invoiceState="locked"` | Excludes from billing; audited |

### 5. `expenses` (Dual Orthogonal Statuses: `paymentStatus` & `approvalStatus`)

| Dimension / Current State | Trigger / Command | Allowed Next State(s) | Mandatory Guards & Invariants | Side Effects |
|---|---|---|---|---|
| `paymentStatus`: *(new)* | `expense.create` | `unpaid` (default) \| `paid` | `expenseAmount > 0`; if `paid`, `paidAmount=expenseAmount`, `paymentDate`, `paymentMode` | Single payment only (`L-06`); zero partial state |
| `paymentStatus`: `unpaid` | `expense.markPaid` | `paid` | `paidAmount === expenseAmount` + `paymentDate` + `paymentMode` | Posts Cash expense journal; Cash P&L eligible |
| `paymentStatus`: `paid` | *(terminal)* | *(none — adjustment only)* | Corrections via `financial_adjustments` (`OOS-09`/immutable) | Audit preserved |
| `approvalStatus`: *(new)* | `expense.create` | `notRequired` (flag OFF) \| `pending` (flag ON) | Per `firm_settings.approvalFlags.expenseRequiresApproval` (`RC-01`) | If OFF, P&L-eligible immediately; if ON, excluded until `approved` |
| `approvalStatus`: `pending` | `approval.decide` | `approved` \| `rejected` | Single-level; `decidedBy !== requestedBy` | `approved` enables P&L & billable wrapper (if `isBillable=true`); `rejected` excluded |

### 6. `billable_activities` *(Reconciled: Prompt vs. ERD `5.24`)*

> **Enum Reconciliation Note:** ERD `5.24` names the locked/billed state `invoiced` (with `lockedByInvoiceId` set) and uses `cancelled` (non-billable operational items are excluded before wrapper creation or marked `nonBillable`). Below maps both canonical names unambiguously: `invoiced` = `locked`.

| Current State | Trigger / Command | Allowed Next State(s) | Mandatory Guards & Invariants | Side Effects |
|---|---|---|---|---|
| *(new)* | `billableActivity.create` | `unbilled` \| `nonBillable` | Unique `{firmId, sourceType, sourceId}`; finalized/approved source | `nonBillable` excluded from invoice picker; separate `billableAmount` vs `counselPayableAmount` |
| `unbilled` | `invoice.createDraft` | `reserved` | Selected inside 1 draft invoice for same `projectId` | Sets `reservedByInvoiceId`; blocks concurrent draft selection |
| `reserved` | `invoice.cancelDraft` / remove line | `unbilled` | Draft not yet finalized | Clears `reservedByInvoiceId` |
| `reserved` | `invoice.finalize` | `invoiced` *(locked)* | Inside finalization ACID tx; matches `reservedByInvoiceId` | Sets `lockedByInvoiceId`; blocks edit/re-billing on source activity |
| `invoiced` *(locked)* | `invoice.cancelFinalized` | `released` → `unbilled` | Only when no active unreversed receipt/credit blocks cancel | Clears lock atomically once; audited release event |
| `unbilled` / `released` | `source.cancel` | `cancelled` | Only if unbilled/unlocked & authorized | Permanently excluded from future invoices |

### 7. `invoices`

| Current State | Trigger / Command | Allowed Next State(s) | Mandatory Guards & Invariants | Side Effects |
|---|---|---|---|---|
| *(new)* | `invoice.createDraft` | `draft` | 1 `projectId`, 1 `billToClientProfileId`, ≥1 unbilled activity | Reserves `activityIds`; snapshots share default |
| `draft` | `invoice.submit` (flag ON) | `pendingApproval` | Calculations valid in `Decimal128` | Creates `approvals` (`pending`) |
| `draft` (flag OFF) / `pendingApproval` | `invoice.finalize` | `finalized` | Approver `≠ creator` (when flag ON); reservations valid; idempotency key | Permanent FY `invoiceNumber`; locks activities; balanced accrual journal; async PDF |
| `draft` | `invoice.cancel` | `cancelled` | Reason mandatory | Releases reservations; retains number if already exposed |
| `finalized` | `clientPayment.post` / `creditNote.post` | `partPaid`, `paid` | Derived remaining balance `>0` (`partPaid`) or `===0` (`paid`) | Never mutates original line/tax amounts |
| `partPaid` | `clientPayment.post` / `creditNote.post` | `partPaid`, `paid` | Derived remaining balance recomputed in tx | — |
| `paid` / `partPaid` | `refund_reversals.post` | `partPaid`, `finalized` | Reversal/refund reopens due via linked record | Original invoice remains immutable |
| `finalized` | `invoice.cancelFinalized` | `cancelled` | Zero active unreversed allocations/credit notes | Reserved `invoiceNumber`; reversal journal; releases eligible activities |

### 8. `client_payments` & `counsel_payments`

| Entity / Current State | Trigger / Command | Allowed Next State(s) | Mandatory Guards & Invariants | Side Effects |
|---|---|---|---|---|
| `client_payments`: *(new)* → `draft` | `clientPayment.draft` | `posted` (via atomic post) | `Gross = TDS + Net`; 100% allocated; no overpay; same payer & firm | Allocates FY `receiptNumber`; creates allocations + balanced journal + PDF |
| `client_payments`: `posted` | `refund_reversals.post` (partial) | `partiallyRefunded` *(or partial reversal view)* | `amount <= remainingRefundable`; idempotent | Original receipt unchanged; reversal journal + reopened invoice balance |
| `client_payments`: `posted` / `partiallyRefunded` | `refund_reversals.post` (full) | `refunded` / `reversed` | Full remaining reversed/refunded | Original receipt unchanged; reversal journal |
| `counsel_payments`: *(new)* → `draft` | `counselPayment.create` | `pendingApproval` (if configured) \| `posted` | 1 counsel + 1 project; Staff **blocked**; `Gross = TDS + Net <= payable` | Allocates `paymentNumber`; posts payout journal |
| `counsel_payments`: `posted` | `refund_reversals.post` | `reversed` *(partial tracked via linked sum)* | Linked reversal `<= remainingReversible` | Restores counsel/project payable balance |

### 9. `approvals`

| Current State | Trigger / Command | Allowed Next State(s) | Mandatory Guards & Invariants | Side Effects |
|---|---|---|---|---|
| *(new)* | `approval.submit` | `pending` | Partial unique active `pending` per `(firmId, targetType, targetId)` | Records `snapshot` + `history[0]`; notifies approvers |
| `pending` | `approval.approve` | `approved` | Single-level; **`decidedBy !== requestedBy`**; authorized approver | Appends `history[]`; triggers target commit/unlock |
| `pending` | `approval.reject` | `rejected` | `decidedBy !== requestedBy`; reason required | Appends `history[]`; target remains editable/excluded per type |
| `pending` | `approval.cancel` | `cancelled` | Requester withdraws or parent draft cancelled | Appends `history[]`; releases pending lock |

---

## Section E — Exception, Concurrency, Retry & Failure-Path Matrix (Sub-phase `003.4`)

| Workflow / Command | 1. Normal Path | 2. Reject Path | 3. Cancel Path | 4. Retry / Network Timeout | 5. Duplicate-Submit | 6. Stale-Data | 7. Concurrent-Update & Mitigation |
|---|---|---|---|---|---|---|---|
| **Shared Create / Merge** | Global code alloc (`SC-`/`SCA-`), insert + alias + audit; merge repoints & writes redirect | Invalid master ref, non-SA merge, disallowed CR patch → `400`/`403` | Abandon form or withdraw CR (`withdrawn`); no target mutation | `idempotency_records` replays merge/CR decision result | Double-click blocked by unique `sharedClientCode` / `{entityType, sourceId}` + soft client/hard case dup checks | CR `proposedPatch.oldSnapshot` checked against current doc; mismatch → `409` | Two admins merge same `sourceId`: unique index `{entityType, sourceId}` on `shared_merge_history` allows exactly 1 winner; 2nd gets `409`. |
| **Project Create & FY File Numbering** | Atomic `sequence_counters` `$inc` + insert `projects`, `project_clients`, `project_counsels`, `project_assignments` | 0 or 2 primary clients, unauthorized `isRestricted` case, cross-firm client → `400`/`403`/`404` | Draft discarded before save; abort rolls back uncommitted counter | Replay via `idempotencyKey`; never consumes 2nd `fileNumber` | Unique `{firmId, fileNumber}` + `{firmId, sharedCaseId}` (if policy checks) / idempotency guard | Optimistic `version` check on project edit (`{_id, firmId, version}`) → `409` | Two concurrent creates get distinct numbers atomically via MongoDB `findOneAndUpdate` `$inc` inside short tx. |
| **Hearing / Drafting Finalize** | Validate Judge/dates (`completionDate`), resolve W.E.F. fee, freeze `feeSnapshot`, create `billable_activities` | Excluded fields (`itemNo`/`hearingOutcome`), missing `completionDate`, wrong Judge mapping → `400` | Drafting moved to `cancelled` (reason + audit; excluded from billing) | Idempotent wrapper `{firmId, sourceType, sourceId}` prevents duplicate fee wrapper | Double-click finalize hits unique source wrapper index → replays/returns `409` | Newer fee version saved during edit does not alter already-saved snapshot; `version` mismatch on edit → `409` | Two users finalize same draft simultaneously: conditional update `{status: {$ne: "finalized"}}` inside tx ensures exactly 1 snapshot & wrapper. |
| **Expense Approval / Pay** | Save `unpaid` (`notRequired` or `pending`); single `markPaid` (`paidAmount = expenseAmount`) + journal | Partial pay, excluded field (`paidBy`/`vendorName`), self-approve → `400`/`403` | Creator deletes (soft-archives) / cancels pending approval before decision | `idempotencyKey` on `approve` & `markPaid` prevents duplicate journal post | Unique pending approval index + unique journal `{firmId, sourceType, sourceId}` | Paying an expense edited by creator concurrently → `version` mismatch `409` | Two operators click `markPaid` concurrently: atomic tx filter `{_id, firmId, paymentStatus: "unpaid"}` ensures 1 commits, 2nd returns `409`. |
| **Invoice Draft / Finalize / Cancel** | Draft reserves `activityIds`; approve (`≠ creator`); atomic finalize assigns FY number, locks activities, posts journal | Multi-project, invalid client, RCM mismatch, creator self-approve → `400`/`403` | Draft cancel releases reservations; finalized cancel reserves number & reverses journal | **Mandatory `idempotencyKey`** replays finalized invoice (zero double number); PDF retry runs async safely | Duplicate finalize blocked by idempotency + unique `{firmId, invoiceNumber}` + unique journal source | Activity edited or released mid-draft → revalidation inside finalize tx aborts with `409` | Two drafts race for same `billable_activity`: atomic conditional update `{status: "unbilled"}` → `"reserved"` inside tx ensures 1 winner, 2nd gets `409`. |
| **Client Receipt Allocation** | `Gross = TDS + Net`, 100% allocated to ≥1 invoices, atomic post + FY receipt no. + balanced journal | Unallocated ₹1, overpay, wrong payer (`D-04`), TDS mismatch, unauthorized Staff → `400`/`403` | User discards unsaved draft; failed tx rolls back receipt + allocations + journal | **Mandatory `idempotencyKey`**; payload tamper with same key → `409` (`requestHash` mismatch) | Unique `{firmId, receiptNumber}` + unique journal source prevents double posting | Invoice receives credit note or other payment before submit → balance recomputed inside tx → `409` | Two operators allocate against same invoice concurrently: both txs read & write invoice inside replica-set tx; write-conflict retry forces 2nd tx to see reduced balance and reject overpay (`FIN-007`). |
| **Counsel Payout** | 1 counsel + 1 project, `Gross = TDS + Net <= payable`, atomic post + journal | Staff `403` (`RBAC-005`), cross-project payout, overpay, missing TDS balance → `400`/`403` | Cancel draft payout before posting; reverse posted via `refund_reversals` | **Mandatory `idempotencyKey`** replays posted payout | Unique `{firmId, paymentNumber}` + unique journal source | New fee override/reversal lands mid-draft → payable recomputed inside tx → `409` | Two payouts race on same `counsel + project` remaining payable: serialized write-conflict retry inside tx guarantees `sum(payouts) <= payable`. |
| **Credit Note / Reversal** | Linked doc + approval (`≠ creator`) + balanced reversal journal | Amount `>` remaining creditable/refundable, self-approve, closed period (`H-09`) → `400`/`403`/`409` | Cancel draft CN before post; posted reversal is immutable | **Mandatory `idempotencyKey`** prevents duplicate refund/credit posting | Unique `{firmId, creditNoteNumber}` + reversal remaining-amount check | Concurrent payment reduces refundable/creditable balance → tx recompute returns `409` | Two refunds race on same allocation: remaining-amount check + write lock inside tx prevents over-refunding. |
| **Document Upload / Versioning** | Validate MIME/size/scan → write private storage → tx writes `document_versions` + flips `currentVersionId` | Bad MIME/disguised `.exe`, wrong `firmId`/owner, unassigned Staff → `400`/`403`/`404` | Upload aborted mid-stream → orphan storage object flagged for cleanup; prior version untouched | Checksum/idempotent retry skips duplicate byte writes | Unique `{firmId, documentId, versionNo}` prevents version collisions | Two users upload `v2` concurrently: `versionNo` unique index causes 2nd tx to retry as `v3` (never overwrites `v2`) | Object write happens before DB pointer flip; if DB tx aborts, prior `currentVersionId` stays consistent. |

---

## Section F — Phase 003 Review & Sign-Off Block

> Phase `P003` exit gate (Roadmap p.13): *"Process maps reviewed by product owner, finance representative and tech lead."*

| # | Reviewer Role | Review Scope | Status | Date |
|---:|---|---|---|---|
| 1 | **Product Owner (Client)** | Sections A–C workflows, canonical 12-value `linkType` enum, `RC-01`–`RC-04` compliance, `H-01`/`H-04`/`H-05`/`H-06`/`D-06` safe baselines | `Pending Review` | `2026-12-29` |
| 2 | **Finance / CA Representative** | Invoice GST/RCM/`roundOff`, TDS `Gross = TDS + Net`, Counsel W.E.F. decoupling, single-payment expense, credit notes/reversals, Dual P&L, `H-02`/`H-03`/`H-07`–`H-09`/`D-04`/`D-08` | `Pending Review` | `2026-12-29` |
| 3 | **Development / Technical Lead** | 9/9 state machines, ACID transaction scopes, `idempotency_records`, optimistic concurrency, and all 7 failure/concurrency paths (Section E) | `Prepared — Ready for Review` | `2026-12-29` |
