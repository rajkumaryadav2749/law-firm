# Project Baseline — Single Source of Truth (Phase 001)

> **System:** Multi-Firm Law Firm Management System & Legal Accounting ERP  
> **Phase Executed:** `P001` — Source-of-Truth Revalidation & Kickoff (Sub-phases `001.1` – `001.4`)  
> **Baseline Version:** `v1.0`  
> **Baseline Date:** `2026-12-29`  
> **Status:** `In Review` (Locked Baseline ready for Project Owner sign-off and Phase `P002` kickoff)  
> **Governance Companion:** [phase-tracker.md](file:///c:/Users/inoce/Desktop/new%20project/docs/phase-tracker.md)

---

## Section A — Source Repository Manifest (Sub-phase `001.1`)

All four authoritative source PDFs reside untouched inside `docs/`. No source PDF may be modified, renamed, moved, or deleted.

| # | Document Title | Exact File Path | Version | Pages | File Size | Authority Scope | Status |
|---|---|---|---|---:|---:|---|---|
| 1 | Multi-Firm Law Firm Management System — Complete Project SRS & Master Handover Book | `docs/Multi_Firm_Law_Firm_Complete_Project_SRS_Master_Handover_v1.0.pdf` | `v1.0` | 223 | 2,708,286 bytes | Business & Functional Authority (Master Book Parts 1–15, plus Appendices A–D) | `Locked Baseline` |
| 2 | Multi-Firm Law Firm Management System — Database Design & Entity Relationship Model (MongoDB) | `docs/Multi_Firm_Law_Firm_MongoDB_Database_Design_ERD_v1.0.pdf` | `v1.0` | 86 | 2,567,646 bytes | Data & Schema Contract (44 logical MongoDB collections, BSON types, indexes, validators, ERDs, accounting posting templates) | `Locked Baseline` |
| 3 | Multi-Firm Law Firm Management System — Development Master Roadmap (MERN Stack) | `docs/Multi_Firm_Law_Firm_Management_System_MERN_Development_Roadmap_v1.0.pdf` | `v1.0` | 51 | 1,771,089 bytes | 100-Phase Execution Contract (`P001`–`P100`, 400 sub-phases, milestones `M0`–`M10`, demo gates `DEMO 0`–`DEMO 10`) | `Locked Baseline` |
| 4 | UI Color Palette & Design Usage Guide | `docs/System_UI_Color_Palette.pdf` | `v1.0` | 6 | 80,227 bytes | Visual Design & Accessibility Token System (styling only — subordinate to functional/security rules) | `Locked Baseline` |

### Consolidated Baseline Coverage

This single baseline consolidates all of the following authoritative artefacts preserved within the four source PDFs:

- **Original single-firm intake brief** (`Appendix D` of the Master SRS, 14 pages — historical scope-origin reference only; superseded wherever later multi-firm rules apply).
- **24-page multi-firm SRS & functional specification** (referenced in Appendix A p.1 as the 24-page multi-firm architecture guide; preserved as Appendix A `Original Finalized SRS`: 1 divider page + 23 numbered SRS pages, `Page 1 of 23` – `Page 23 of 23`).
- **Discovery Q&A log (`Q1`–`Q64`)** and original client Q&A reference logs (`A1–A7`, `B1–B15`, `C1–C12`, `D1–D13`, `E1–E9`, `F1–F7`, `G1–G16`, `H1–H20`) in Appendix A.
- **12 Locked Database Rules (`L-01` to `L-12`)** (Master Book Part 12.1 & Appendix A Sec. 15).
- **First 16 Clarification Answers (`C16-01` to `C16-16`)** (Master Book Part 12.2).
- **Final 6 Authoritative Clarifications (`C22-01` to `C22-06`)** (Master Book Part 12.3).
- **44 Logical MongoDB Collections & ERD Design** (Standalone ERD PDF & Appendix B of Master SRS — 4 domain ERDs + Figure 1 tenant boundary map).
- **System UI Color Palette & Accessibility Tokens** (`System_UI_Color_Palette.pdf` — 8 CSS tokens, contrast ratios, component recipes).

> [!NOTE]
> **Cross-Document Inventory & Canonical Naming Notes**
> - Canonical tenant field name is `firmId` (camelCase, `ObjectId`), superseding `firm_id` wording that appears in older Appendix A SRS excerpts. Do **not** mix `firmId` and `firm_id`.
> - Canonical Shared Client privacy field name is `sharingConsent` (`true` = shared per platform policy; `false` = restricted to `privateOwnerFirmId`), avoiding the semantic inversion of `isPrivate`.
> - Unresolved policy, statutory tax, privacy-consent, and operational decisions are **not** guessed; they are isolated in **Section D — Decision Hold Register**.

---

## Section B — Contradiction Precedence & Conflict Resolution Register (Sub-phase `001.2`)

### 1. Formal Precedence Hierarchy (Highest to Lowest)

1. **Latest Client Clarifications (`C22-01` through `C22-06`) & explicit engineering decisions locked by Project Owner** (Tech Stack & clean `client/` + `server/` MVC repository layout).
2. **Locked Database Rules (`L-01` through `L-12`), Resolved Contradictions Table (`RC-01` through `RC-09`), and `C16-01` through `C16-16`.**
3. **Consolidated Multi-Firm SRS Master Handover & MongoDB Database Design ERD `v1.0`.**
4. **System UI Color Palette `v1.0`** (visual styling and tokens only — never overrides functional, authorization, tenancy, or security rules).
5. **Original Single-Firm Intake Brief (`Appendix D`)** (historical baseline; superseded wherever later multi-firm rules add, restrict, or change behavior).

If any requirement lacks an approved governing rule, developers must **hold** the behavior behind a documented `Decision Hold` rather than inventing a policy.

### 2. Resolved Contradictions Table (`RC-01` – `RC-09`)

| ID | Topic | Earlier Ambiguity / Conflict | Final Governing Rule | Source | Owner | Status | Date |
|---|---|---|---|---|---|---|---|
| `RC-01` | Expense Approval Workflow | Direct P&L addition vs. `Approve` permission on expenses | Default **OFF** (`expenseRequiresApproval: false` per firm). When OFF, direct entry is P&L-eligible per policy. When ON, routes through `Pending -> Approved / Rejected`; only `Approved` expenses count in P&L. No schema change required to toggle. | SRS Part 12.4 / App. A Sec. 2 #1 / `C22-05` | Product Owner + Firm Admin | `Locked` | `2026-12-29` |
| `RC-02` | Cause List Item / Serial No. | Possible Item/Serial No. input on hearing form vs. grouped Cause List | Strictly **EXCLUDE** `Item/Serial No.` (plus `Bench Type`, `Stage`, coded `Outcome`, and `Hearing Time`) from the Court Transaction input form. Printable Cause List groups strictly by `Forum / Court Number / Judge / Counsel`. | SRS Part 12.4 / App. A Sec. 2 #2 / `E1` | Product Owner | `Locked` | `2026-12-29` |
| `RC-03` | Expense Bill Attachment | Bill upload allowed vs. exclusion of reimbursement fields | Optional bill upload via the central polymorphic `documents` collection. Strictly **EXCLUDE** `paidBy`, `vendorName`, and `reimbursementStatus` fields (and `quantity x rate` math). | SRS Part 12.4 / App. A Sec. 2 #3 / `F3`, `F6` | Product Owner | `Locked` | `2026-12-29` |
| `RC-04` | Upcoming Hearings vs. Calendar | Dashboard upcoming hearings vs. explicit exclusion of Calendar UI / sync | **NO** Calendar UI and **NO** Google/Outlook calendar sync. Dashboard Upcoming Hearings uses an indexed `court_transactions.nextHearingDate` list query (`{ firmId: 1, nextHearingDate: 1 }`). | SRS Part 12.4 / App. A Sec. 2 #4 / `E4`, `H17` | Product Owner | `Locked` | `2026-12-29` |
| `RC-05` | Ledger Opening Balance | No manual Opening Balance entry vs. ledger requiring an Opening Balance row | **NO** manual Opening Balance table or input form. Compute Opening Balance dynamically in date-range ledgers (`fromDate` to `toDate`) as the sum of all eligible transactions strictly prior to `fromDate`. (Controlled migration opening journals are permitted via `journal_entries.sourceType = "openingMigration"` only.) | SRS Part 12.4 / App. A Sec. 2 #5 / `G16`, `Q48` | CA + Product Owner | `Locked` | `2026-12-29` |
| `RC-06` | Super Admin Group Finance Summary | Optional group summary for Super Admin vs. firm confidentiality / missing Sec. 13 | Hidden by default (`allowGroupFinanceSummary: false` per firm). Super Admin sees a firm's financial summary **ONLY** when explicitly enabled by that firm — summary figures only, never underlying client/counsel detail. | SRS Part 12.4 / App. A Sec. 2 #6 / `A1`, `A2` | Product Owner + Security Lead | `Locked` | `2026-12-29` |
| `RC-07` | Global Reference Master Authority | Older App. A permission matrix (`Sec. 4.2`) and `E3` implied Firm Admin directly manages/edits global masters & judges | **Super Admin** directly manages and approves Forums, Courts, Benches, Judges, Case Types, and Sub-Types. **Firm Admin** submits Add/Edit requests only; unapproved values never become globally visible. | Precedence #2 / SRS Part 3.6 & 12.4 / `L-10` / `C16-04` / `Q24` | Product Owner + Tech Lead | `Locked` | `2026-12-29` |
| `RC-08` | UI Palette Header Firm Switcher vs. Auth Rule | `System_UI_Color_Palette.pdf` p.1 mockup displays `"Firm A v"` and p.5 instructs *"Keep the firm switcher obvious"* | Per Precedence Rules #1/#2 (SRS `A4`, `Q1`, Roadmap `P016.3`), **single-login multi-firm switching is NOT allowed**. Each user has a separate account per firm (`Firm Code + Email/Mobile + Password`). The top workspace header **MUST** display a static logged-in **Firm Name / Firm Code Badge** with **no dropdown switcher**. | Precedence #1/#2 (SRS `A4`, `Q1`, `P016.3`) overriding UI Palette p.1/p.5 | Security Lead + Development Lead | `Locked` | `2026-12-29` |
| `RC-09` | Repository Layout (Monorepo vs. Clean MVC) | Roadmap Sec. 4 & `P007.2` propose `apps/web`, `apps/api`, `apps/worker`, `packages/*` monorepo | Per explicit Project Owner lock, the repository uses a **clean, explainable `client/` + `server/` MVC MERN structure** (with `services/` layer inside `server/src/` for domain/accounting logic and `jobs/` for background tasks). **NO** `apps/` or `packages/` wrapper folders. | Precedence #1 — Explicit Project Owner Lock | Project Owner + Development Lead | `Locked` | `2026-12-29` |

---

## Section C — Master Locked Rules Summary

### 1. Twelve Locked Database Rules (`L-01` – `L-12`)

| ID | Locked Rule | Key Data / Enforcement Requirement |
|---|---|---|
| `L-01` | Shared Case → multiple Projects; 1 Project → multiple Invoices; 1 Invoice → **exactly 1** Project | No multi-project clubbing in one invoice; same firm may link multiple Projects to one `sharedCaseId`. |
| `L-02` | 1 Invoice → **exactly 1** Bill-To Client; multi-client billing allocation at Project Client link / invoice level | `project_clients` holds default share (percentage or fixed amount); copied to invoice `shareSnapshot`; override never mutates prior invoices. |
| `L-03` | `clientBillableAmount` and `counselPayableAmount` are strictly separate concepts/fields | Default carryover may match initially, but each field is stored independently with original + overridden values and reason. |
| `L-04` | No advance / unallocated payments and no overpayment | Total gross receipt (incl. TDS) must allocate 100% to eligible invoice balances without exceeding any invoice balance. |
| `L-05` | TDS tracked at payment / allocation level (`Gross = TDS + Net`) | Applies to both Client Receipts (`client_payments` + `client_payment_allocations`) and Counsel Payouts (`counsel_payments`). |
| `L-06` | Expense settlement is single-payment only (`paidAmount = expenseAmount`) | New expenses default `unpaid` (`paidAmount = 0`). No partial or installment settlements. |
| `L-07` | User uniqueness is firm-wise; same email/mobile across different firms is allowed | Partial unique indexes on `{ firmId: 1, normalizedEmail: 1 }` and `{ firmId: 1, normalizedMobile: 1 }`; login uses `Firm Code + Email/Mobile + Password`. |
| `L-08` | Creator can edit own submitted entry until approval or invoice lock even when general Edit permission is OFF | Does not bypass validation, tenant scope, immutability, or self-approval bans; blocks immediately on approval/finalization/lock. |
| `L-09` | Field-wise firm client overrides survive shared directory updates | Approved global updates to `shared_clients` refresh only non-overridden fields in `client_profiles`. |
| `L-10` | Global reference masters are centrally controlled by Super Admin | Forums, Courts, Benches, Judges, Case Types, and Sub-Types; Firm Admin submits change requests only (`RC-07`). |
| `L-11` | Single-level approval for specified financial operations; creator can **NEVER** self-approve | Applies to Expenses (when toggle ON), Counsel Fee Override, Invoice Finalization, Financial Adjustments, and Credit Notes (see `C22-05`). |
| `L-12` | Appeal relationships supported at both Shared Case and Project levels independently | Public court hierarchy in `case_related_links`; firm-private appeal/related-matter links in `project_related_links`. |

### 2. Final Six Authoritative Clarifications (`C22-01` – `C22-06`)

| ID | Topic | Locked Governing Rule |
|---|---|---|
| `C22-01` | Confidential / In-Camera Cases | `shared_cases.isRestricted` (default `false`). When `true`, visible **only** to `creatorFirmId` + explicitly linked `authorizedFirmIds`; strictly **excluded** from Global Shared Search. |
| `C22-02` | Drafting Activity Date | Default Activity Date for W.E.F. fee lookup is **Completion / Finalized Date** (actual completion/entered date). `assignedDate` and `filedDate` remain separate reference fields and must never substitute for it. |
| `C22-03` | GST Rounding & RCM Display | Invoice total rounds to nearest rupee using **half-up** rounding with a separate `roundOff` line. Under RCM (`isReverseCharge: true`), tax is **excluded** from `invoiceTotal` and displays separate note: `"Tax Payable under Reverse Charge"`. |
| `C22-04` | Canonical `16 × 6` Permission Matrix | **16 modules:** `Firm Master`, `Shared Directory`, `Client Master`, `Counsel Master`, `Project Master`, `Court Transactions`, `Counsel Transactions`, `Drafting`, `Expenses`, `Client Billing`, `Counsel Payments`, `Payment Receive`, `Payment Pay`, `Reports & Ledgers`, `User & Staff Management`, `Documents` × **6 actions:** `View`, `Add`, `Edit`, `Delete`, `Approve`, `Export`. Non-applicable (`N/A`) actions are hidden in UI and denied by backend. |
| `C22-05` | Approval Defaults (Firm-Configurable) | `Expense Approval = OFF (false)`; `Counsel Fee Override = ON (true)`; `Invoice Finalization = ON (true)`; `Other Financial Adjustments = ON (true)`; `Credit Note Approval = ON (true)`. All five are firm-configurable in `firm_settings.approvalFlags`. |
| `C22-06` | Shared Client Privacy Toggle | `shared_clients.sharingConsent` (default `true` = shared per platform policy; `false` = restricted to `privateOwnerFirmId` only, excluded from cross-firm search, autocomplete, duplicate checks, analytics, and exports). **Caveat:** default `true` is **not** legal proof of client consent (see `H-04` / `D-03`). |

### 3. Key Highlights from `C16-01` – `C16-04` (Plus Cross-Referenced Foundation Rules)

- **`C16-01` — Dual Client Codes:** Global `shared_clients.sharedClientCode` (e.g., `SC-0001`) is distinct from firm-private `client_profiles.internalClientCode` (e.g., `FA-CL-001`).
- **`C16-02` — Judge Master Mapping:** Judge master is globally mapped to `Forum / Bench`; hearing entry selects exactly **one** Judge from a single dropdown; `shared_cases.currentJudgeId` is optional informational metadata. (Confidential case flag later resolved by `C22-01`.)
- **`C16-03` — Pre-Filing Duplicate Detection:** Match key is `Forum + Bench + Sub-Case Type + Filing/Diary No. + Diary Year`, plus `CNR` where available. When Diary No. is absent, show a **soft** Cause Title / Parties duplicate warning and **allow save**.
- **`C16-04` — Global Reference Master Governance:** Super Admin directly manages and approves Forums, Courts, Benches, Judges, Case Types, and Sub-Types; Firm Admin submits Add/Edit requests only (aligned with `RC-07` / `L-10`).

*(Note: Remaining answers `C16-05`–`C16-16` are consolidated into `L-01`–`L-12`, `C22-01`–`C22-06`, and Sections E–G; full text resides in Master Book Part 12.2.)*

---

## Section D — Decision Hold Register (Sub-phase `001.2`)

> [!WARNING]
> **Implementation Rule:** Every item below is **unresolved**. Developers and AI agents MUST implement only the documented safe baseline and keep policy choices configurable or gated behind sign-off — **never guess**.

### 1. SRS Open Sign-Off Items (`H-01` – `H-14`)

| Hold ID | ERD Cross-Ref | Topic | What Must Be Decided | Safe Implementation Baseline (Do Not Guess) | Owner | Required Before | Status | Date |
|---|---|---|---|---|---|---|---|---|
| `H-01` | `D-01` | Activity / client billing share edge case | An indivisible billable activity cannot split across multiple invoices, yet a Project can have multiple clients with billing shares. Confirm which single Bill-To Client receives an indivisible activity and how share %/amount affects invoice totals. | Assign each whole billable activity to one invoice / Bill-To Client; copy `project_clients` share default as snapshot; do **not** pro-rate or split one activity into fragments. | Product Owner + Firm Admin Rep. | Invoice workflow freeze (`P056`–`P057`) | `Decision Hold` | `2026-12-29` |
| `H-02` | `D-02`, `D-07` | RCM statutory / accounting treatment | Display note and `invoiceTotal` exclusion are locked (`C22-03`). CA must approve statutory invoice format, liability posting, SAC/tax registers, COA mapping, and reconciliation. | Store `rcmTaxNoteAmount` separately; keep `invoiceTotal` excluding RCM; display `"Tax Payable under Reverse Charge"`; keep COA/posting templates flagged draft until CA signs off. | Chartered Accountant (CA) | Production finance sign-off (`P074`–`P076`) | `Decision Hold` | `2026-12-29` |
| `H-03` | `D-02` | GST component rounding | Invoice total half-up `roundOff` is locked (`C22-03`). Define precision/rounding per tax component (CGST/SGST/IGST), per-line vs. invoice-level tax split, and credit-note/negative cases. | Compute in `Decimal128` with high internal precision; persist pre-round total, `roundOff`, and tax snapshots; expose configurable rounding rules for CA-approved fixtures. | Chartered Accountant (CA) | Finance test fixture freeze (`P058`–`P059`) | `Decision Hold` | `2026-12-29` |
| `H-04` | `D-03` | Consent evidence & privacy authority | `sharingConsent` toggle behavior is locked (`C22-06`). Confirm consent capture source, evidence fields, opt-out/revocation workflow, private directory handling, and legal sufficiency. | Default `sharingConsent: true` per policy; enforce strict exclusion when `false`; support optional provenance fields (source/date/actor/evidence) without asserting the boolean is legal proof of consent. | Client Legal / Privacy Owner | Real client data onboarding (`P025`, `P093`) | `Decision Hold` | `2026-12-29` |
| `H-05` | — | Restricted case access grants | Visibility is locked to `creatorFirmId` + `authorizedFirmIds` (`C22-01`). Define who can grant/revoke access, how recipient firms are identified, audit lifecycle, and exceptional Super Admin visibility. | Enforce strict read exclusion from Global Shared Search; only creator firm + explicit allowlist can view shared metadata; keep Super Admin content access denied unless explicitly mandated & audited. | Product Owner + Security Lead | Restricted case release (`P027`) | `Decision Hold` | `2026-12-29` |
| `H-06` | — | Backdated activity / fee snapshot freeze point | Define whether backdated entries are allowed after newer W.E.F. fee versions exist, and whether snapshot freezes at completion, approval, or invoice finalization. | Resolve W.E.F. by actual Activity Date (Drafting = Completion/Finalized Date); never silently re-rate after finalization/billing; require explicit override reason + approval if adjusted. | Product Owner + Finance | Fee calculation freeze (`P032`–`P033`, `P047`) | `Decision Hold` | `2026-12-29` |
| `H-07` | — | TDS allocation rounding | Approve header vs. allocation-level TDS distribution and rounding/reconciliation rules across multi-invoice client receipts and counsel payout installments. | Require exact `Decimal128` equality (`Gross = TDS + Net`) at both payment header and every allocation/payout row; block posting on any mismatch. | Chartered Accountant (CA) | Receipts/payouts production (`P065`–`P066`, `P072`) | `Decision Hold` | `2026-12-29` |
| `H-08` | — | Expense recognition policy | Clarify accrual timing for paid/unpaid, approved/unapproved, and billable/non-billable project expenses. | Follow locked rule: include approved/direct project expenses (including non-billable); when `expenseRequiresApproval=true`, exclude `Pending`/`Rejected`; Cash P&L counts `paid` only. | CA + Product Owner | P&L sign-off (`P073`, `P081`–`P082`) | `Decision Hold` | `2026-12-29` |
| `H-09` | — | Financial year close & closed-period adjustments | Define closing-period locks, backdated entry restrictions, post-close credit notes, and journal corrections. | Never mutate/delete posted journals; use linked reversal/adjustment journals; support period-lock configuration stub pending CA sign-off. | CA + Firm Admin Rep. | Production accounting close (`P079`) | `Decision Hold` | `2026-12-29` |
| `H-10` | — | Data retention & archival | Approve retention durations for audit logs, documents/versions, financial records, and suspended/archived firms; define purge & legal-hold procedures. | Soft-delete/archive only; zero hard-delete on financial/shared/audit records; **no** TTL deletion on financial or permission audit events until signed off. | Client + Security / Legal | Production launch (`P090`, `P099`) | `Decision Hold` | `2026-12-29` |
| `H-11` | — | RPO / RTO & restore cadence | Baseline specifies daily automated backups with 30–90 day retention; exact RPO, RTO, and restore-drill cadence must be signed off with tested evidence. | Design for MongoDB Atlas PITR + daily automated backups; treat concrete RPO/RTO targets as pending until infra sign-off & rehearsal. | Client + Infrastructure Lead | Production launch (`P091`, `P097`, `P099`) | `Decision Hold` | `2026-12-29` |
| `H-12` | — | Bank reconciliation scope | Scope includes Cash/Bank/UPI reports, but no bank-statement import/reconciliation workflow. Confirm report-only for v1 or issue formal Change Request. | Build Cash/Bank/UPI transaction reports only; do **not** build statement import or auto-reconciliation. | Product Owner + CA | Finance v1 freeze (`P085`) | `Decision Hold` | `2026-12-29` |
| `H-13` | — | Performance targets (SLOs) | Define realistic concurrency, data volume, report ranges, and P95 latency targets from pilot usage. | Apply indexed queries and pagination ceilings; ERD suggests P95 `<500 ms` list / `<800 ms` search / `<1.5 s` routine tx as non-binding engineering baselines only. | Development Lead + Client | Load-test exit (`P091`) | `Decision Hold` | `2026-12-29` |
| `H-14` | — | Migration source quality | Confirm legacy files/spreadsheets per firm, duplicate resolution authority, missing historical fee rates, and opening historical journal method. | Do not invent historical fee snapshots; flag gaps in `migration_exceptions`; load opening balances only via approved balanced `openingMigration` journals. | Client Data Owner + CA | Migration rehearsal (`P093`–`P095`) | `Decision Hold` | `2026-12-29` |

### 2. Additional ERD Open Decisions Mapped (`D-04` – `D-09`)

*(Note: `D-01`, `D-02`, `D-03`, and `D-07` are already cross-mapped into `H-01`–`H-04` above; the table below captures every remaining ERD Ch. 18 item so zero decisions are missed.)*

| Hold ID | SRS Cross-Ref | Topic | What Must Be Decided | Safe Implementation Baseline (Do Not Guess) | Owner | Required Before | Status | Date |
|---|---|---|---|---|---|---|---|---|
| `D-04` | — | Third-party client payer exception | Confirm whether a client receipt may ever be paid by a client profile other than the Bill-To Client. | **Not allowed** by default (`payerClientProfileId === invoice.billToClientProfileId`). Do not implement override without explicit approval (`payerOverrideType`, reason, approval). | Product Owner + CA | Receipt allocation build (`P066`) | `Decision Hold` | `2026-12-29` |
| `D-05` | — | Exact default role-template seed matrix | Client locked the `16 × 6` module/action framework (`C22-04`) but did not finalize exact initial ON/OFF defaults for each seeded role template (`Senior Associate`, `Junior Associate`, `Court Clerk`, `Accountant`). | Seed templates with **least privilege** (deny-by-default; Staff `Payment Pay` blocked); let Firm Admin configure per firm. | Firm Admin Rep. + Product Owner | Role template seed (`P017`, `P096`) | `Decision Hold` | `2026-12-29` |
| `D-06` | — | Client synopsis approval mandatory flag | SRS states `Draft -> Approved` workflow for Client Synopsis; confirm whether approval is mandatory for all firms or configurable. | Retain `draft -> pendingApproval -> approved` state machine; never expose unapproved Client Synopsis as Client Shareable. | Product Owner + Firm Admin Rep. | Court transaction release (`P041`) | `Decision Hold` | `2026-12-29` |
| `D-07` | `H-02` | Exact statutory accounting / COA mappings | Starter 16-account COA in ERD Sec. 6.2 is recommended, not CA-certified. Confirm final account codes, groupings, reimbursable expense income vs. offset, and year-end treatment. | Seed editable starter COA only for dev/staging; block production posting until CA signs off final account map. | Chartered Accountant (CA) | Journal engine (`P074`) | `Decision Hold` | `2026-12-29` |
| `D-08` | — | Credit note numbering prefix series | File, Invoice, and Receipt FY numbering prefixes are locked (`C16-11`); confirm whether Credit Notes use a dedicated prefix series (e.g., `CN`) or another statutory pattern. | Support separate configurable `creditNote` sequence in `sequence_counters` (firm + FY, never reused). | Firm Admin Rep. + CA | Credit note build (`P062`) | `Decision Hold` | `2026-12-29` |
| `D-09` | — | Date-only IST timezone & time precision | Hearings and drafting are primarily date-based; confirm exact canonical storage/display rules for date-only values and optional conference/internal times in `Asia/Kolkata` (`IST`). | Persist timestamps in UTC alongside canonical `Asia/Kolkata` business-date semantics (no ambiguous local parsing); do not invent calendar/time-slot subsystems. | Product Owner + Development Lead | DB foundation (`P012`, `P042`) | `Decision Hold` | `2026-12-29` |

---

## Section E — Stakeholder & Sign-Off Governance Map (Sub-phase `001.3`)

| # | Stakeholder Role | Primary Responsibilities | Mandatory Sign-Off Gates | Status |
|---|---|---|---|---|
| 1 | **Product Owner (Client)** | Owns business workflows, project/client share rules, Bill-To behavior, private/shared visibility, scope exclusions, and Change Requests. | `P001` Baseline, `DEMO 0`–`DEMO 10`, `H-01`/`H-05`/`H-06`/`H-12`, UAT acceptance (`P098`), Go-Live (`P100`). | `Identified — Pending Naming` |
| 2 | **Firm Admin Representative** | Owns role-template defaults (`D-05`), approval settings, FY numbering prefixes (`D-08`), document access, and day-to-day operational fit. | `P004` access truth table, `P019` settings/defaults, `P063` billing/PDFs, `P096` onboarding, `P098` UAT. | `Identified — Pending Naming` |
| 3 | **Chartered Accountant (CA)** | Owns GST/RCM/roundOff statutory treatment (`H-02`/`H-03`), TDS allocation rounding (`H-07`), COA & journal templates (`D-07`), expense recognition (`H-08`), Accrual & Cash P&L golden fixtures, credit notes, and period close (`H-09`). | `P059` golden invoice fixtures, `P074` COA lock, `P082` Dual P&L & ledger tie-out, `P095` migration reconciliation, `P098` UAT. | `Identified — Pending Naming` |
| 4 | **Security / Technical Lead** | Owns multi-tenant `firmId` isolation, auth/session security, RBAC & server-side field redaction, private object storage, audit retention (`H-10`), backup/RPO/RTO drills (`H-11`), and pen-test sign-off. | `P014`/`P020` tenant isolation, `P029` shared privacy, `P051` file security, `P090` hardening, `P097` independent review & DR drill. | `Identified — Pending Naming` |
| 5 | **Development Lead** | Owns 44-collection schema integrity, `Decimal128` arithmetic, ACID transactions, API contracts, indexes/validators, automated tests, CI/CD, and release/rollback readiness. | `P006` ADRs, `P009` test harness, every phase DoD gate, `P091` load/resilience, `P099` go-live rehearsal. | `Identified — Pending Naming` |
| 6 | **UAT Users (`Firm Admin`, `User`/Associate, `Staff`/Court Clerk)** | Executes role-specific pilot testing across **at least 2 independent firms** with synthetic/anonymized data before go-live. | `P096` training completion, `P098` two-firm pilot UAT scripts & defect triage. | `Identified — Pending Naming` |

---

## Section F — Locked Technical, Architectural & Business Constraints (Sub-phase `001.4`)

| Category | Locked Constraint / Standard | Governance Rule / Notes |
|---|---|---|
| **Frontend Stack** | React + TypeScript (strict) + Vite + Tailwind CSS | Explicit Project Owner stack lock (replaces Roadmap's generic MUI recommendation). React Router, TanStack Query, React Hook Form + Zod, and accessible table/component primitives introduced as needed. |
| **Backend Stack** | Node.js Active LTS + Express 5 + TypeScript (strict) | REST API versioned at `/api/v1`; modular MVC + `services/` domain layer + `jobs/` background workers. Pin exact versions at `P006`–`P007`. |
| **Database & ODM** | MongoDB Atlas (native replica set) + Mongoose ODM | Supports multi-document ACID transactions. All monetary & percentage values use **`Decimal128`** — zero JS floating-point (`Number`/`double`) money math. |
| **File Storage** | Private object storage (S3-compatible / MinIO local) | Binary bytes live outside MongoDB; MongoDB stores metadata, opaque storage key, SHA-256 checksum, version history, and access scope only. |
| **UI Color Tokens (`System_UI_Color_Palette.pdf`)** | `--color-primary: #172536` · `--color-secondary: #24364A` · `--color-background: #F5F3EE` · `--color-surface: #FFFFFF` · `--color-accent: #B5975A` · `--color-muted: #8995A2` · `--color-text-muted-readable: #65717F` · `--color-border: #E4E7E9` | Gold `#B5975A` is accent only (`<=5%` visual weight); text on gold **MUST** be `#172536` (5.57:1 AA) — never small gold text on white (2.79:1). `#8995A2` is for low-priority/disabled/decorative only (3.05:1); use `#65717F` for readable helper copy, timestamps, and metadata (4.97:1 on `#FFFFFF`, 4.49:1 on `#F5F3EE`). Shared Directory uses a restrained gold `"Shared"` marker. **Tenant isolation is strictly backend-enforced, never by UI styling/badges.** |
| **Header Identity Badge** | Static logged-in **Firm Name / Firm Code Badge** | Overrides `"Firm A v"` mockup (`RC-08`). No cross-firm dropdown switcher. |
| **Repository Structure Lock** | Clean **`client/` + `server/` MVC MERN** + `docs/` | **Overrides** Roadmap monorepo (`RC-09`). Zero `apps/` or `packages/` wrapper folders. Inside `server/src/`, use MVC folders plus `services/` (domain/accounting logic) and `jobs/` (background tasks). |
| **Deployment & Scale** | Single web application, single MongoDB Atlas logical database, India-region hosting | Initial **3–4** independent law firms; typical ~5–20 staff and a few hundred active cases/firm (planning assumption, not hard cap). Architected to scale to **40+ firms** without early sharding. |
| **User Panels** | **4 Panels:** `Super Admin`, `Firm Admin`, `User`, `Staff` | Separate firm-scoped accounts per firm (`Firm Code + Email/Mobile + Password`). Super Admin is platform-level only (`platform_admins`), never implicitly entitled to private firm legal/financial data. |
| **Language & Localization** | English UI and English PDFs only | No Hindi / bilingual UI or PDFs in v1. |
| **Currency & Calendar** | Currency: `INR` (`Decimal128`); Financial Year: **April – March** (`YYYY-YY`); Business Timezone: `Asia/Kolkata` (`IST`) | Firm-specific FY-resetting atomic sequences (`sequence_counters`) for File, Invoice, and Receipt numbers; cancelled numbers remain permanently reserved. |
| **Data Integrity & Deletion** | Soft-delete/archive everywhere; immutable posted financial records | Corrections strictly via linked credit notes, cancellations, refunds, reversals, or approved adjustments. Zero hard-delete on shared references, financial postings, document versions, or audit logs. |
| **Audit & Privacy Hygiene** | Append-only `audit_events` (old vs. new redacted values, actor, role, timestamp, reason) | **NO** IP address or device fingerprint stored in login or audit logs (`H8`, ERD `5.37`). Passwords hashed securely (Argon2id/bcrypt); PAN/GSTIN/bank secrets encrypted & masked. |

---

## Section G — Strict Out-of-Scope Guardrail Register (Sub-phase `001.4`)

Do **NOT** design, scaffold, or build any of the following without a formally approved Change Request and impact assessment:

| # | Explicitly Excluded Feature | Governing Reference |
|---:|---|---|
| 1 | External Client or Counsel Login Portals | SRS Part 9.5 / `H6` |
| 2 | Separate Task Assignment Module (tasks are derived from operational activity statuses) | SRS Part 9.5 / `E9` |
| 3 | Built-in Calendar UI or Google / Outlook Calendar Sync | SRS Part 9.5 / `RC-04` / `H17` |
| 4 | eCourts / CNR Live API Integration | SRS Part 9.5 / `H17` |
| 5 | Online Payment Gateway Integration (Razorpay / PayU / Stripe) | SRS Part 9.5 / `H17` |
| 6 | Bulk CSV / Excel User Import Tool as a product feature *(only controlled migration tooling in `P094`–`P095` for onboarding)* | SRS Part 9.5 / `H17` |
| 7 | Email / SMS / WhatsApp Automated Reminders *(in-app notification bell only)* | SRS Part 9.5 / `H16` |
| 8 | Hindi / Bilingual UI or PDFs | SRS Part 1.4, 9.5 / `H18` |
| 9 | Cheque Clearing / Cheque Bounce Workflow | SRS Part 9.5 / `G13` |
| 10 | Manual Opening Balance Table or Entry Form | SRS Part 9.5 / `RC-05` / `G16` |
| 11 | Multiple Bank Accounts per Firm *(single primary bank account & single primary GSTIN per firm in v1)* | SRS Part 9.5 / `G14`, `Q45` |
| 12 | Non-Project General Firm Overhead Expenses *(rent, salaries, electricity)* | SRS Part 9.5 / `F5` |
| 13 | Client Billing Rate Card *(fees resolve via Counsel W.E.F. fee structure)* | SRS Part 9.5 / `G2` |
| 14 | Advance / Retainer Unallocated Payment Adjustment Flow | SRS Part 9.5 / `L-04` / `G9`, `Q41` |
| 15 | Receivable / Payable Ageing Analysis Reports *(0–30 / 31–60 / 90+ days)* | SRS Part 9.5 / `H11` |
| 16 | IP / Device Tracking in User / Staff Activity & Audit Reports | SRS Part 2.5, 9.1 / `H8`, `Q62` |

**Additional Locked Data / Output Exclusions from SRS Part 9.5 (Recorded for Completeness):**

| # | Explicitly Excluded Element | Governing Reference |
|---:|---|---|
| 17 | Bank QR, signatory block, or client synopsis clutter on standard Client Invoice PDF *(logo/header + Terms & Conditions only)* | SRS Part 4.13, 9.5 / `G8` |
| 18 | Bank Details, PAN, and Bar Council Enrollment Number inside Counsel Master (`counsel_profiles`) | SRS Part 4.5, 9.5 / `D2` |
| 19 | Extra counsel fee heads (`Mentioning`, `Pass-Over`, `Part-Heard`) beyond the 6 approved categories | SRS Part 4.5, 9.5 / `D8` |

---

## Section H — Phase 001 Baseline Sign-Off Block

> Phase `P001` exit gate (Roadmap p.13): *"Baseline signed; every decision has source, owner, status and date."*

| # | Stakeholder | Sign-Off Scope | Status | Date |
|---:|---|---|---|---|
| 1 | **Product Owner (Client)** | Sections A–G, precedence hierarchy (`RC-01`–`RC-09`), out-of-scope guardrails, `H-01`/`H-05`/`H-06`/`H-12` acknowledgment | `Pending Review` | `2026-12-29` |
| 2 | **Firm Admin Representative** | Operational workflows, `C22-04`/`C22-05` defaults, `D-05`/`D-06`/`D-08` holds acknowledgment | `Pending Review` | `2026-12-29` |
| 3 | **Chartered Accountant (CA)** | Locked tax/TDS/P&L rules (`C22-03`, `L-04`–`L-06`, `RC-05`), CA decision holds (`H-02`, `H-03`, `H-07`, `H-08`, `H-09`, `D-07`) | `Pending Review` | `2026-12-29` |
| 4 | **Security / Technical Lead** | Tenant isolation, `RC-08` auth/header rule, `C22-01`/`C22-06` privacy flags, no IP/device tracking, `H-04`/`H-10`/`H-11` | `Pending Review` | `2026-12-29` |
| 5 | **Development Lead** | 4-PDF manifest integrity, `RC-09` clean `client/` + `server/` MVC lock, stack lock, 44-collection baseline, readiness for `P002` | `Prepared — Ready for Review` | `2026-12-29` |
