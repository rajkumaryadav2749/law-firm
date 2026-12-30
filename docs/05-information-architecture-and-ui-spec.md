# Information Architecture, UI Design Spec & Prototype Blueprint (Phase 005)

> **System:** Multi-Firm Law Firm Management System & Legal Accounting ERP  
> **Phase Executed:** `P005` — Information Architecture & Clickable Prototype Blueprint (`DEMO 0`, Sub-phases `005.1` – `005.4`)  
> **Baseline Reference:** [01-project-baseline.md](file:///c:/Users/inoce/Desktop/new%20project/docs/01-project-baseline.md)  
> **RTM:** [02-requirement-traceability-matrix.md](file:///c:/Users/inoce/Desktop/new%20project/docs/02-requirement-traceability-matrix.md)  
> **Processes & State Machines:** [03-business-processes-and-state-machines.md](file:///c:/Users/inoce/Desktop/new%20project/docs/03-business-processes-and-state-machines.md)  
> **Access Matrix & Journeys:** [04-personas-access-matrix-and-journeys.md](file:///c:/Users/inoce/Desktop/new%20project/docs/04-personas-access-matrix-and-journeys.md)  
> **Visual Token Source:** `docs/System_UI_Color_Palette.pdf` (`v1.0`, 6 pages)  
> **Governance Tracker:** [phase-tracker.md](file:///c:/Users/inoce/Desktop/new%20project/docs/phase-tracker.md)  
> **Version / Date:** `v1.0` | `2026-12-29`  
> **Status:** `In Review` (**Blueprint for live React + Tailwind CSS shell built in `P007`–`P010`; zero throwaway `.html` files**)

> [!CAUTION]
> **NON-PRODUCTION PROTOTYPE LABEL (`DEMO 0` & `DEMO 1`)**  
> All mockups and early shell builds driven by this spec **MUST** display a persistent subtle top strip:  
> **`NON-PRODUCTION PROTOTYPE — VISUAL & NAVIGATION REVIEW ONLY (NO REAL DATA OR SECURITY CLAIMS)`**  
> Visual colors, `"Shared"` markers, and hidden menu links NEVER act as security boundaries; tenant isolation and RBAC are enforced strictly by the Express backend ([04-personas-access-matrix-and-journeys.md](file:///c:/Users/inoce/Desktop/new%20project/docs/04-personas-access-matrix-and-journeys.md#section-c--9-step-deterministic-permission-scope--field-redaction-engine-sub-phase-0043)).

---

## Section A — Design System & Tailwind CSS Token Architecture

### A.1 Central CSS Custom Properties (`client/src/styles/tokens.css`) & Tailwind Mapping

```css
/* Source of Truth: docs/System_UI_Color_Palette.pdf (p.6) */
:root {
  /* 8 Locked Project Brand & Neutral Tokens */
  --color-primary: #172536;             /* Identity, navy sidebar, page titles, primary actions */
  --color-secondary: #24364A;           /* Secondary nav, selected/hover navy surfaces */
  --color-background: #F5F3EE;          /* Warm off-white default page canvas */
  --color-surface: #FFFFFF;             /* Cards, forms, tables, dialogs, drawers */
  --color-accent: #B5975A;              /* Muted gold accent ONLY (<=5% visual weight) */
  --color-muted: #8995A2;               /* Low-priority metadata, disabled, decorative icons */
  --color-text-muted-readable: #65717F; /* Accessible helper text, timestamps, metadata */
  --color-border: #E4E7E9;              /* Card, table, input borders & dividers */

  /* Restrained Semantic Status Tokens (ALWAYS paired with word + icon; never color alone) */
  --color-status-success-text: #1E563B;
  --color-status-success-bg: #EBF5EF;
  --color-status-warning-text: #7A5410;
  --color-status-warning-bg: #FBF4E4;
  --color-status-danger-text: #8B2635;
  --color-status-danger-bg: #FBECEE;
  --color-status-neutral-text: #475467;
  --color-status-neutral-bg: #F2F4F7;
}
```

**Visual Balance Guideline (`System_UI_Color_Palette.pdf` p.2):** `65–75%` light background/surfaces (`#F5F3EE`, `#FFFFFF`) · `20–30%` navy structure/text (`#172536`, `#24364A`) · `≤ 5%` muted gold emphasis (`#B5975A`). One unified palette serves every firm — never re-theme the app per tenant; communicate tenant identity solely via the static Firm Name/Code badge and firm logo.

**Tailwind v4 / Config Theme Mapping:**

| Tailwind Utility Alias | CSS Variable | Hex | Primary Usage |
|---|---|---|---|
| `brand-primary` | `--color-primary` | `#172536` | Sidebar background, table headers, primary button fill, headings |
| `brand-secondary` | `--color-secondary` | `#24364A` | Active/hover sidebar row, supporting navy UI |
| `canvas` | `--color-background` | `#F5F3EE` | Main workspace backdrop behind cards |
| `surface` | `--color-surface` | `#FFFFFF` | Cards, forms, tables, modals, drawers |
| `brand-accent` | `--color-accent` | `#B5975A` | Gold CTA fill, `"Shared"` marker/keyline, active nav left bar, focus accent |
| `text-low` | `--color-muted` | `#8995A2` | Disabled states, decorative icons only |
| `text-muted` | `--color-text-muted-readable` | `#65717F` | Helper text, timestamps, secondary table labels |
| `border-default` | `--color-border` | `#E4E7E9` | Dividers, card outlines, input strokes |

### A.2 Strict Accessibility, Contrast & Typography Guardrails

| Foreground | Background | Ratio (`Palette PDF p.3`) | Rating / Enforcement Rule |
|---|---|---:|---|
| `#172536` Primary | `#FFFFFF` Surface | `15.51:1` | **AAA** — excellent for all text |
| `#24364A` Secondary | `#FFFFFF` Surface | `12.34:1` | **AAA** — excellent for all text |
| `#172536` Primary | `#F5F3EE` Background | `13.98:1` | **AAA** — excellent for all text |
| `#172536` Primary | `#B5975A` Accent | `5.57:1` | **AA** — **MANDATORY** text color on gold fills (NEVER white text on gold) |
| `#65717F` Readable Muted | `#FFFFFF` Surface | `4.97:1` | **AA** — suitable for normal helper text, timestamps, metadata |
| `#65717F` Readable Muted | `#F5F3EE` Background | `4.49:1` | **AA boundary** *(use `#65717F` on `#FFFFFF` cards wherever possible, or bold/`≥14px` on `#F5F3EE`)* |
| `#8995A2` Muted | `#FFFFFF` Surface | `3.05:1` | **FAIL normal body** — disabled/decorative/low-priority only |
| `#B5975A` Accent | `#FFFFFF` Surface | `2.79:1` | **FAIL small text** — never use small gold text on white; use gold borders/icons/fills with `#172536` label |

- **Typography & Numeric Hygiene:** Clean sans-serif stack (`Inter`, system-ui fallback), English UI & English PDFs only (`OOS-08`), zero decorative gradients/heavy shadows (use spacing, borders, and typographic hierarchy). All currency/percentage/quantity columns use `tabular-nums`, right-aligned, **Indian grouping** (`₹1,25,000.00`).
- **Focus Rule:** Every interactive control shows a visible `2px` focus ring (`#B5975A` border + `#172536` offset ring via `focus-visible:outline-2`).

### A.3 Reusable Shared Component Library Specification (`client/src/components/`)

| Component | Variants & Visual Recipe | Required Interactive States |
|---|---|---|
| `Button` | `primary` (fill `#172536`, text `#FFFFFF`), `accent` (fill `#B5975A`, text `#172536`), `secondary` (fill `#FFFFFF`, `1px #172536` outline/text), `ghost`, `danger` (restrained `#8B2635` outline/fill for destructive confirms) | Default, hover, `focus-visible`, active, disabled (`opacity-50`, cursor-not-allowed), loading (spinner + double-submit lock) |
| `Card` & `KpiCard` | `#FFFFFF` surface, `1px solid #E4E7E9`, crisp radius (`8px`), calm padding; `KpiCard` shows uppercase `#65717F` label, `#172536` `tabular-nums` metric, optional restrained delta chip | Loading skeleton, empty (`—`), clickable drill-down hover, permission-omitted (never renders hidden KPI) |
| `Input`, `Select`, `DateInput`, `Textarea`, `Checkbox`, `Toggle` | `#FFFFFF` surface, `1px solid #E4E7E9`, `#172536` text, `#65717F` helper copy, `#8995A2` placeholder; focus uses `#B5975A` border + focus ring | Default, hover, focus, filled, read-only/locked (with lock icon tooltip), inline error (`#8B2635` + `aria-describedby`), disabled |
| `DataTable` | Sticky `#172536` header with `#FFFFFF` uppercase `11–12px` labels; calm row hover (`#F5F3EE`/60%), `1px #E4E7E9` dividers, dense/comfortable toggle, right-aligned `tabular-nums` numeric cols, cursor/page footer + filter bar | Skeleton rows, empty state, error retry banner, sort indicators, row-action kebab respecting permissions, sticky first col on narrow viewports |
| `Badge` & `SharedScopeMarker` | Semantic pill = tinted bg + dark text + **icon + word** (`Active`, `Pending`, `Approved`, `Overdue`, `Finalized`, `Cancelled`). **`SharedScopeMarker`** = subtle `#B5975A` keyline/fill chip with `#172536` label **`GLOBAL / SHARED`** exclusively on Shared Directory screens *(UI marker only, never access control)* | Static / tooltip describing which basic identity fields are shared |
| `Modal` / `ConfirmDialog` & `SlideOverDrawer` | `#FFFFFF` surface, dimmed `#172536`/40% backdrop, `#172536` title, `#65717F` supporting text, clear primary/secondary footer actions | Focus trap, `Escape` closes & restores trigger focus, busy submit lock, dirty-form discard confirm |
| `Toast` & `AlertBanner` | Top-right `Toast` (`aria-live="polite"`); inline `AlertBanner` (`info`, `warning` e.g. soft duplicate notice, `error` e.g. validation summary `aria-live="assertive"`) | Dismissible, optional action button (e.g., *"Use Existing"*, *"Refresh"*) |
| `EmptyState`, `SkeletonLoader`, `ErrorFallback`, `PermissionDeniedState` | Calm `#FFFFFF` card, zero noisy cartoon graphics; `EmptyState` renders `ADD` CTA only if permitted; `ErrorFallback` prints Request/Correlation ID + Retry; `PermissionDeniedState` (`403`) never confirms whether an unassigned record exists | Accessible headings, keyboard-reachable recovery button |

---

## Section B — Four Panel Shells, Navigation Trees, Top Bar & Route Map (Sub-phase `005.1`)

### B.1 Separate Authentication Routes

| Route | Panel | Fields & UX Flow | Explicit Exclusions |
|---|---|---|---|
| `/login` | Firm Admin, User, Staff | `Firm Code`, `Email or Mobile`, `Password`, Forgot Password link → reset token flow, forced reset screen when `mustResetPassword === true`. | No "Remember cross-firm workspace", no firm switcher, no client/counsel portal link (`OOS-01`), no Hindi toggle (`OOS-08`). |
| `/platform/login` | Super Admin (`platform_admins`) | `Email`, `Password`, optional MFA step. **Zero `Firm Code` input.** | Never routes into `/app/*` firm workspace directly. |

### B.2 Shared Workspace Shell Layout

- **Left Persistent Sidebar (`#172536`, `256px` expanded / `72px` icon rail on laptop / off-canvas drawer on `<1024px`):** Brand mark, grouped panel navigation, active item highlighted with `#24364A` surface + `3px` `#B5975A` left accent bar + `#FFFFFF` text. Links are **dynamically omitted** by `evaluatePermission()`.
- **Top Workspace Bar (`#FFFFFF`, `60px` height, `1px solid #E4E7E9` bottom border):**
  1. Breadcrumbs (`Workspace > Module > Record Code`)
  2. **Static Firm Identity Badge** (firm logo/initials + Firm Name + Firm Code, e.g., `Verma & Associates · FA`) — **strictly NO dropdown switcher (`RC-08`)**
  3. **Financial Year Selector** (`FY 2026-27`, April–March default; custom date range picker on dashboards/reports)
  4. **In-App Notification Bell** + unread counter (Upcoming Hearings, Pending Approvals, Overdue Invoices, Drafting Due Dates, Shared Change Request outcomes — **in-app only, `OOS-07`**)
  5. **User Profile & Session Menu** (User Name, single Role Template label, Change Password, Sign Out)
- **Non-Production Prototype Banner** (active during `DEMO 0` / `DEMO 1`, disabled only for real UAT/Prod).

### B.3 Complete Navigation Tree & URL Route Map Across All 4 Panels

#### Panel 1 — Super Admin (`/platform/*`) — **10 Routes**

| Route Path | Module / Screen | Authority | Assigned-Project Scoped? | Notes |
|---|---|---|---|---|
| `/platform/dashboard` | Platform Overview (+ Opt-In Group Finance Summary) | `platform_admins` | No (`GLOBAL`) | Firm financial summaries **strictly hidden** unless `allowGroupFinanceSummary === true` (`RC-06`). |
| `/platform/firms` | Firm Registry & Onboarding | `platform_admins` | No (`GLOBAL`) | Create/Activate/Suspend/Archive (`pending\|active\|suspended\|archived`). |
| `/platform/firms/:firmId` | Firm Metadata Detail & Opt-In Summary | `platform_admins` | No (`GLOBAL`) | Zero private projects/hearings/strategy/docs (`H-05`). |
| `/platform/admins` | Platform Admins & Firm Admin Provisioning | `platform_admins` | No (`GLOBAL`) | Create Firm Admin invite links. |
| `/platform/reference-masters` | Global Reference Masters (`forum/court/bench/judge/caseType/subCaseType`) | `platform_admins` | No (`GLOBAL`) | Direct CRUD & approve (`RC-07`). |
| `/platform/change-requests` | Shared Directory & Master Change-Request Queue | `platform_admins` | No (`GLOBAL`) | Field-level before/after diff review. |
| `/platform/merge-tool` | Duplicate Merge & Redirect History | `platform_admins` | No (`GLOBAL`) | Impact preview + `shared_merge_history`. |
| `/platform/archives` | Soft-Archived Shared Records | `platform_admins` | No (`GLOBAL`) | Restore / inspect links (no hard-delete). |
| `/platform/health` | Platform Health, Queues & Backup Monitor | `platform_admins` | No (`GLOBAL`) | Replica/worker/backup status (`H-11`). |
| `/platform/audit` | Scoped Platform Audit Log | `platform_admins` | No (`GLOBAL`) | Zero IP/device fields (`OOS-16`). |

#### Panels 2, 3 & 4 — Firm Workspace (`/app/*`) — **37 Canonical Routes** *(Dynamically Filtered Per Panel & RBAC)*

| Route Path | Screen | Required Module & Action | Firm Admin | User (Assoc.) | Staff (Clerk) | Scoped? | Notes |
|---|---|---|---|---|---|---|---|
| `/app/dashboard` | Role Dashboard (FY default + Upcoming Hearings list) | Authenticated | `10 KPIs` | `8 KPIs`* | `7 KPIs` | User/Staff | *KPI #8 gated; **NO Calendar UI** (`OOS-03`). |
| `/app/shared/clients` | Shared Client Directory | `SHARED_DIRECTORY:VIEW` | Full (+CR) | Search/View/Add | Search/View/Add | No (`SHARED`) | Gold `GLOBAL / SHARED` marker. |
| `/app/shared/cases` | Shared Case Directory | `SHARED_DIRECTORY:VIEW` | Full (+CR) | Search/View/Add | Search/View/Add | No (`SHARED`) | Excludes `isRestricted=true` from search (`C22-01`). |
| `/app/shared/change-requests` | Firm Change Request Submissions | `SHARED_DIRECTORY:VIEW` (`firmAdmin`) | Submit/Track | Hidden | Hidden | Firm | Global edits approved by SA only (`RC-07`). |
| `/app/clients` | Private Client Profiles | `CLIENT_MASTER:VIEW` | Yes | Perm | Perm | Firm | `FA-CL-001` codes + overrides (`L-09`). |
| `/app/clients/:id` | Client Profile Detail & History | `CLIENT_MASTER:VIEW` | Yes | Perm | Perm | Firm | Masked PAN/GSTIN; project/payment tabs. |
| `/app/counsels` | Counsel Master | `COUNSEL_MASTER:VIEW` | Yes | Perm | Perm | Firm | Excludes Bank/PAN/Enrollment (`OOS-18`). |
| `/app/counsels/:id` | Counsel Detail & W.E.F. Fee Versions | `COUNSEL_MASTER:VIEW` | Yes | Perm | Perm | Firm | 6 heads only (`OOS-19`); override req. |
| `/app/projects` | Project Master List | `PROJECT_MASTER:VIEW` | All firm | Assigned | Assigned | User/Staff | Multi-filter bar; pre-filing badge. |
| `/app/projects/new` | New Project Wizard | `PROJECT_MASTER:ADD` | Yes | Perm | Hidden | Firm | Requires `≥1` client, exact 1 Primary. |
| `/app/projects/:id` | Project Tabbed Workspace | `PROJECT_MASTER:VIEW` | All firm | Assigned | Assigned | User/Staff | 8 tabs (see Sec. C.4). |
| `/app/hearings` | Court Transactions List & Entry | `COURT_TRANSACTIONS:VIEW` | All firm | Assigned | Assigned | User/Staff | Strict fields (`RC-02`). |
| `/app/cause-list` | Printable Daily Cause List | `COURT_TRANSACTIONS:VIEW` | All firm | Assigned | Assigned | User/Staff | Grouped `Forum/Court/Judge/Counsel`; NO Item No. |
| `/app/conferences` | Counsel Conferences | `COUNSEL_TRANSACTIONS:VIEW` | All firm | Assigned | Assigned | User/Staff | `Chamber/Court/Online/Phone/Other`. |
| `/app/drafting` | Drafting & Settling | `DRAFTING:VIEW` | All firm | Assigned | Assigned | User/Staff | `1x/2x/3x`; `completionDate` W.E.F. (`C22-02`). |
| `/app/internal-activities` | Internal Activities | `COURT_TRANSACTIONS:VIEW` | All firm | Assigned | Assigned | User/Staff | Project-linked only (`OOS-12`). |
| `/app/transaction-history` | 5 Central Activity History Views | Source module `VIEW` | All firm | Assigned | Assigned | User/Staff | Daily/Date/Project/Counsel/Prev. Hearings. |
| `/app/expenses` | Expenses | `EXPENSES:VIEW` | All firm | Assigned | Assigned | User/Staff | Single settlement (`L-06`); `RC-03`. |
| `/app/documents` | Central Documents Vault | `DOCUMENTS:VIEW` | All firm | Assigned | Assigned | User/Staff | Versioned; private signed-URL downloads. |
| `/app/billable-activities` | Unbilled Billable Activities | `CLIENT_BILLING:VIEW` | Yes | Perm | Hidden | User | Separate client billable vs. counsel cost. |
| `/app/invoices` | Client Invoices List & Drafts | `CLIENT_BILLING:VIEW` | Yes | Perm | Hidden | User | `1 Invoice = 1 Project & 1 Bill-To Client`. |
| `/app/invoices/:id` | Invoice Builder / Detail / PDF Preview | `CLIENT_BILLING:VIEW` | Yes | Perm | Hidden | User | GST, RCM note, half-up `roundOff`. |
| `/app/credit-notes` | Credit Notes | `CLIENT_BILLING:VIEW` | Yes | Perm | Hidden | User | Default approval ON (`C22-05`). |
| `/app/client-payments` | Client Receipts & Multi-Invoice Allocations | `PAYMENT_RECEIVE:VIEW` | Yes | Perm | Opt-in only | User/Staff | `Gross=TDS+Net`; zero advance/overpay. |
| `/app/counsel-payments` | Counsel Payables & Payout Installments | `PAYMENT_PAY:VIEW` | Yes | Perm | **BLOCKED** | User | Hard `staff` ceiling (`RBAC-005`). |
| `/app/adjustments` | Financial Adjustments | `REPORTS_LEDGERS:VIEW` / Fin | Yes | Perm | Hidden | Firm | Default approval ON (`C22-05`). |
| `/app/refunds-reversals` | Refunds, Reversals & Cancellations | `PAYMENT_RECEIVE`/`PAY`:`VIEW` | Yes | Perm | Hidden | Firm | Append-only linked events. |
| `/app/accounting/coa` | Chart of Accounts | `REPORTS_LEDGERS:VIEW` | Yes | Perm | Hidden | Firm | CA sign-off banner (`D-07`). |
| `/app/accounting/journals` | Journal Entries (Read-Only) | `REPORTS_LEDGERS:VIEW` | Yes | Perm | Hidden | Firm | Balanced `Decimal128` immutable lines. |
| `/app/accounting/ledgers` | Client / Counsel / Project Ledgers | `REPORTS_LEDGERS:VIEW` | Yes | Perm | Hidden | Firm/User | Dynamic Opening `< fromDate` (`RC-05`). |
| `/app/accounting/pnl` | Dual P&L (Accrual vs. Cash) | `REPORTS_LEDGERS:VIEW` + P&L flag | Yes | Flag-gated | Hidden | Firm/User | GST excluded; TDS on separate lines. |
| `/app/approvals` | Unified Single-Level Approvals Queue | Any `APPROVE` toggle | Yes | If approver | If approver | Firm | Creator Approve disabled (`L-11`). |
| `/app/reports` | Reports Suite (`16` / `11` / `9` Catalogue) | `REPORTS_LEDGERS:VIEW` | All 16+ | Up to 11 | Up to 9 ops | User/Staff | Async PDF/`.xlsx` (`EXPORT`); NO Ageing. |
| `/app/settings` | Firm Settings, Numbering, Privacy & Flags | `FIRM_MASTER:VIEW` | Yes | Hidden | Hidden | Firm | 1 bank/GSTIN, 5 approval flags, `allowGroupFinanceSummary`. |
| `/app/users` | Users, Staff & Project Assignments | `USER_STAFF_MANAGEMENT:VIEW` | Yes | **BLOCKED** | **BLOCKED** | Firm | `authzVersion` refresh on save. |
| `/app/role-templates` | Role Templates & 16×6 Matrix Editor | `USER_STAFF_MANAGEMENT:VIEW` | Yes | **BLOCKED** | **BLOCKED** | Firm | 16 `N/A` cells rendered `—` non-interactive. |
| `/app/audit` | Firm Audit Log (Read-Only) | `FIRM_MASTER:VIEW` + `canViewAuditDiffs` | Yes | Hidden | Hidden | Firm | Redacted diffs; NO IP/device (`OOS-16`). |

*(Total firm workspace routes: **37** canonical paths; Super Admin `/platform/*`: **10** paths; Auth: **2** paths → **49** total mapped routes.)*

---

## Section C — Core Lists, Detail Views & Forms Blueprint (Sub-phase `005.2`)

Every form below enforces server-derived `firmId`, `Decimal128` string serialization, inline Zod validation, and zero excluded fields:

| # | Screen Group | Key List Columns & Filters | Primary / Secondary Actions | Exact Included Form Fields & Validations | Explicitly Excluded Fields / UI |
|---:|---|---|---|---|---|
| 1 | **Shared Client & Shared Case Directory** | `Shared Code`, `Name / Cause Title`, `Type / Forum`, `CNR / Diary No.`, `Visibility Chip` · Filters: search text, Client Type, Forum, Bench, Sub-Type, Year | `Search`, `Use Existing & Auto-Fill` (accent gold), `Create New`, `Submit Change Request` (FA) | **Client:** Name, Org, 7 Client Types, Primary/Alt Phones & Emails, Addresses, Contacts, `sharingConsent` toggle (default `true` + plain-language privacy hint, `H-04`). Soft dup warning banner (allow save). **Case:** Case/Sub-Type, Forum/Court/Bench, optional Current Judge, nullable Case No./Year (pre-filing), Filing/Diary No. & Year, CNR, Cause Title, Petitioners/Respondents (+ serial no., opposite counsel), FIR/AY, `isRestricted` toggle + `authorizedFirmIds` (`H-05`). | GSTIN, PAN, billing overrides, private firm status, strategy notes, payment history, other firms' project count, eCourts live fetch button (`OOS-04`). |
| 2 | **Firm Client Profile** | `Internal Code (FA-CL-001)`, `Shared Code (SC-0001)`, `Display Name`, `Override Status`, `Active Projects`, `Status` · Filters: status, category, override flag | `New Client Profile`, `Edit Overrides`, `Reset to Shared` (per field), `View History` | Linked `sharedClientId` (read-only), `internalClientCode` (auto), `billingNameOverride`, `billingAddressOverride`, `gstin`/`pan` (masked unless `canViewTaxAndBankDetails`), `clientCategory`, `relationshipStatus`, `notes`. Shows `Shared` vs `Overridden` pill per field (`L-09`). | Direct edit of canonical `shared_clients` identity, cross-firm client history. |
| 3 | **Counsel Master & W.E.F. Fee Versions** | `Counsel Code`, `Name`, `Counsel Type`, `Active Scope Rates`, `Status` · Filters: type, status, scope | `Add Counsel`, `New Fee Version`, `Request Fee Override` (reason modal) | **Profile:** Name, 6 `counselType` values (`Senior Advocate, AOR, Retainer, External, In-House, Junior Advocate`), Phone, Email, Address, General Details. **Fee Version:** `scopeType` (`Base / Forum / Project`), `effectiveFrom`, `effectiveTo`, **6 locked heads only** (`Appearance Normal`, `Long Argument`, `Drafting/Settling`, `Conference`, `Clerkage` fixed ₹, `Misc`). No-overlap validation. | **Bank Details, PAN, Bar Council Enrollment No.** (`OOS-18`), **Mentioning / Pass-Over / Part-Heard** heads (`OOS-19`), destructive overwrite of old fee version. |
| 4 | **Project Master (List + 8-Tab Workspace)** | `File No.`, `Title / Cause Title`, `Forum`, `Primary Client`, `Status`, `Next Hearing`, `Assigned Team` · Filters: 11 statuses, client, counsel, forum, case type, opening date, assigned user | `New Project` (wizard), `Update Status`, `Link Related Matter`, `Assign Team` | **Tabs:** (1) Overview & Case Details (incl. `representingPartyRole`, Pre-filing badge, Disposal Date/Outcome), (2) Clients & Default Billing Shares (≥1 client, exact 1 Primary; `%` xor fixed ₹), (3) Counsels (`engagementRole`), (4) Team Assignments (`assignedAt`/`unassignedAt` history), (5) Related/Appeal Matters (**Public Case Links** vs. **Private Project Links** clearly separated; 12-value `linkType`), (6) Unified Activity Timeline, (7) Documents, (8) Finance Summary (flag-gated). | Client Billing Rate Card (`OOS-13`), other firms' link indicators, standalone Kanban task board (`OOS-02`). |
| 5 | **Court Transactions & Printable Cause List** | **List:** `Hearing Date`, `Project / File No.`, `Court No.`, `Judge`, `Counsels`, `Client Synopsis Status`, `Next Hearing` · **Upcoming Hearings panel** (indexed list query) | `Log Hearing`, `Approve Client Synopsis` (`D-06`), `Print Cause List` (Today/Tomorrow/Date) | **Strict Hearing Fields ONLY:** `Hearing Date`, `Court Number`, `Judge` (single dropdown constrained to Forum/Bench), `Counsels Appeared` (each tagged `Appearance \| Long Argument`), `Internal Synopsis` (hidden if `!canViewInternalSynopsis`), `Client Synopsis` (`Draft -> Pending Approval -> Approved`), optional `Next Hearing Date`. **Cause List groups strictly by `Forum / Court Number / Judge / Counsel`.** | **Item / Serial No., Bench Type, Stage, Outcome / `hearingOutcome`, Hearing Time** (`RC-02`), **Calendar grid UI / Google/Outlook sync** (`RC-04`, `OOS-03`), multi-judge picker. |
| 6 | **Conferences, Drafting & Internal Activities** | Date, Project, Counsels, Mode / Document Type, Status, Multiplier, Due / Completion / Filed Dates | `Log Conference`, `New Draft`, `Transition Status`, `Log Internal Activity` | **Conference:** Date, Start/End Time (derived duration), Mode (`Chamber/Court/Online/Phone/Other`), Place/Link, `Client Attended`, Clients/Counsels attended, Dual Synopsis, Follow-Up Action & Date. **Drafting:** Document Type (`Petition..Other`), Work Type (`Drafting/Settling`), Assigned Counsel, Stepper (`Assigned -> In Progress -> For Settling -> Finalized -> Filed / Cancelled`), `Single 1x / Double 2x / Triple 3x`, **banner note:** *Completion/Finalized Date drives W.E.F. fee lookup; Assigned & Filed remain separate (`C22-02`)*. **Internal:** Required `projectId`, Date/Time, Attendees, Summary. | Non-project internal activities (`OOS-12`), standalone task manager (`OOS-02`), substituting Assigned/Filed date for W.E.F. lookup. |
| 7 | **Expenses** | `Date`, `Project`, `Category`, `Description`, `Amount`, `Billable`, `Approval`, `Payment Status` · Filters: date, project, category, paid/unpaid, billable, approval | `Add Expense`, `Mark Paid` (single settlement), `Upload Bill`, `Approve/Reject` (when toggle ON) | `Project` (required), `Date`, `Category` (7 defaults + firm custom), `Description`, direct total `Amount` (`Decimal128 > 0`), `Billable / Non-Billable`, `Payment Status` (`Unpaid` default; when `Paid`, locks `paidAmount = expenseAmount` + mandatory `Payment Date` & `Mode`, optional `Ref`), optional Bill Attachment via Documents. | **`paidBy`, `vendorName`, `reimbursementStatus`**, `quantity × rate` inputs (`RC-03`), partial/installment payment input (`L-06`), general firm overhead rent/salary/electricity (`OOS-12`). |
| 8 | **Documents Vault & Version History** | `File Name`, `Owner Entity`, `Category`, `Version`, `Visibility`, `Uploaded By`, `Date` · Filters: owner type, category, visibility | `Upload File`, `Upload New Version`, `Toggle Visibility` (audited), `Download` (signed URL) | Drag-and-drop (`PDF`, `JPG/PNG`, `DOCX` only + size hint), Owner Type + Record selector (10 types), Category, Visibility (`Internal Only` vs `Client Shareable`), Change Summary. Append-only version timeline (`v1, v2...`, SHA-256). | Executable uploads, overwrite/delete version button, public shareable portal link (`OOS-01`). |
| 9 | **Client Billing, Invoices & Credit Notes** | `Invoice No.`, `FY`, `Project`, `Bill-To Client`, `Taxable`, `GST`, `RCM Note`, `Round Off`, `Total`, `Status`, `Paid % / Pending %` | `Create Draft`, `Submit for Approval`, `Finalize & Lock`, `Preview PDF`, `Cancel Invoice`, `Issue Credit Note` | Select **1 Project** + **1 Bill-To Client** → **Unbilled Activity Picker** (checkbox or date range; indivisible-activity notice `H-01`) → separate `Client Billable` vs `Counsel Cost` preview (counsel cost hidden if `!canViewCounselFees`) → live `Decimal128` breakdown: `Taxable Subtotal`, `CGST/SGST` or `IGST` (or `Exempt`), **RCM excluded from total with `"Tax Payable under Reverse Charge"` banner**, separate half-up **`Round Off`** line, `Invoice Total`. Clean PDF preview: **Logo/Header + Terms & Conditions**. | Multi-project clubbing (`L-01`), partial activity split (`H-01`), **Bank QR / Signatory / Client Synopsis on PDF** (`OOS-17`), editing finalized invoice. |
| 10 | **Client Receipts & Multi-Invoice Allocation + Counsel Payouts** | **Receipts:** `Receipt No.`, `Date`, `Client`, `Mode`, `Gross`, `TDS`, `Net`, `Status` · **Payouts:** `Payout No.`, `Counsel`, `Project`, `Installment #`, `Gross`, `TDS`, `Net` | `Record Receipt`, `Allocate Invoices`, `Refund / Reverse`, `Record Counsel Payout` *(hidden/blocked for Staff)* | **Receipt:** 1 Payer Client, Date, Mode (`Cash/UPI/NEFT-RTGS-IMPS/Cheque/Other`), Ref, Header `Gross / TDS / Net` (`Gross = TDS + Net`) + Multi-Invoice Allocation grid showing Remaining Due + **`Unallocated Remainder: ₹0.00` hard lock** (Submit disabled if `≠ ₹0.00`). **Payout:** 1 Counsel + 1 Project, live Remaining Payable card, Installment `Gross / TDS / Net` (`≤ Remaining`). | Advance/Retainer unallocated toggle (`OOS-14`), Overpayment (`L-04`), Online payment gateway checkout (`OOS-05`), Cheque Clearing / Bounce status (`OOS-09`), Staff `Payment Pay` UI (`RBAC-005`). |
| 11 | **Ledgers, Journals & Dual P&L** | **Ledgers:** `Date`, `Ref No.`, `Particulars`, `Debit`, `Credit`, `Running Balance` (drill-down) · **Dual P&L:** Tabbed/side-by-side `Accrual P&L` vs `Cash P&L` | `Apply Date Range`, `Drill to Source / Journal`, `Export PDF / .xlsx` | Date range (`fromDate` to `toDate`, FY default) + Entity selector (`Client / Counsel / Project`). **Row 1 = computed `Dynamic Opening Balance (< fromDate)`**; footer = `Closing Balance`. Cash P&L renders **TDS Receivable / Payable** on separate disclosure lines. | **Manual Opening Balance input form / table** (`RC-05`, `OOS-10`), editing posted journal lines, bank-statement CSV importer (`H-12`). |
| 12 | **Reports Suite, Approvals Queue & 16×6 Matrix Editor** | **Reports:** Catalogue cards (16/11/9 scoped) + filter bar + async job status toast · **Approvals:** Target, Submitted By, Amount, Age, Actions · **Matrix:** 16 rows × 6 action cols | `Run Report`, `Export PDF / .xlsx`, `Approve / Reject` (reason modal), `Save Role Template` | Reports filter by Date/Client/Counsel/Project/FY; clean `.xlsx` + letterhead PDF. Approvals Queue **disables `Approve`** on own submissions with tooltip *"Creators cannot approve their own records"* (`L-11`). 16×6 Matrix renders the **16 `N/A` cells as disabled `—` markers** (never checkboxes). | **Ageing Analysis (`0–30/31–60/90+`)** (`OOS-15`), **Bulk ZIP invoice download**, **IP / Device columns** in Activity Reports (`OOS-16`), bulk CSV user import button (`OOS-06`), Email/SMS/WhatsApp reminder toggles (`OOS-07`). |

---

## Section D — Universal UI States, Responsive Breakpoints & Keyboard Accessibility Flows (Sub-phase `005.3`)

### D.1 Mandatory 6 UI States (Every Screen & Async Widget)

| State | Visual & Interaction Specification |
|---|---|
| **1. Loading** | Geometry-matched `SkeletonLoader` (`#E4E7E9` subtle pulse on `#FFFFFF` cards/rows — zero jarring full-page spinners). Buttons show inline spinner + `disabled` double-submit lock. |
| **2. Empty** | Calm `#FFFFFF` card explaining *why* empty (e.g., *"No hearings recorded for this project yet"* or *"No matching results"*). Single primary CTA shown **only** when user holds `ADD` permission. |
| **3. Error** | Safe user-readable message (no stack traces, no Mongo errors), monospace **Request / Correlation ID** copy chip for support, and `Retry` button. |
| **4. Validation Error** | Inline field-level error (`#8B2635`) linked via `aria-describedby` + top `AlertBanner` (`aria-live="assertive"`) summarizing all errors and moving focus to first invalid field. |
| **5. Permission Denied (`403`)** | Dedicated `PermissionDeniedState` naming the blocked capability without leaking whether an unassigned or other-firm record exists (distinct from neutral `404 Not Found`). |
| **6. Success / Stale Conflict (`409`)** | Dismissible `Toast` (`aria-live="polite"`) confirming action + link to created record; `409 Conflict` opens a Stale Data modal displaying *"Another user updated this record"* with **`Reload Latest`** primary action (never silently overwrites). |

### D.2 Responsive Tailwind CSS Breakpoints

| Breakpoint | Range | Sidebar / Nav | KPI Grid | Tables & Forms |
|---|---|---|---|---|
| **Desktop XL** | `>= 1280px` (`xl:`) | Expanded `256px` `#172536` sidebar | `4–5` columns | Full dense tables, 2–3 column forms |
| **Laptop / Small Desktop** | `1024px – 1279px` (`lg:`) | Collapsible `72px` icon rail ↔ `256px` | `3` columns | Horizontal scroll wrapper + sticky col #1 on wide finance tables |
| **Tablet** | `768px – 1023px` (`md:`) | Off-canvas slide-over `#172536` drawer | `2` columns | Scrollable table + stacked 2-column forms |
| **Mobile** | `< 768px` (default) | Hamburger drawer in `60px` top bar | `1` column | Card-list fallback or pinned horizontal scroll; full-width sticky bottom form bar |

### D.3 Keyboard & WCAG 2.1 AA Accessibility Flows

- Skip-to-main-content link as first focusable element; semantic `<nav>`, `<main>`, `<header>`, `<th scope="col">`, and `<label htmlFor>`.
- Logical `Tab` / `Shift+Tab` order across sidebar, top bar, filter bar, table row actions, and modal controls.
- `Escape` closes active `Modal` / `SlideOverDrawer` / popover and **restores focus** to the triggering button.
- Focus trap inside open modals; arrow-key navigation inside tab lists, select dropdowns, and date pickers.
- `aria-live="polite"` for success/export toasts; `aria-live="assertive"` for form validation & critical errors; `aria-disabled` with tooltip explanation on blocked self-approval buttons.
- Every status badge combines **icon + text label + semantic tint** (never color alone).

---

## Section E — `DEMO 0` Prototype Walkthrough Script & Client Feedback Classification (Sub-phase `005.4`)

> **Walkthrough Banner (Displayed Throughout `DEMO 0`):**  
> **`NON-PRODUCTION PROTOTYPE — VISUAL & NAVIGATION REVIEW ONLY (NO REAL DATA OR SECURITY CLAIMS)`**

### E.1 Structured 6-Journey `DEMO 0` Script

| Step | Journey Demonstrated | Key Screens Visited | Decision / Validation Checkpoint for Client |
|---:|---|---|---|
| 1 | **Super Admin Firm Onboarding** | `/platform/login` → `/platform/dashboard` → `/platform/firms` → `/platform/reference-masters` → `/platform/change-requests` | Confirm firm status flow, global master governance (`RC-07`), and opt-in-only Group Finance Summary (`RC-06`). |
| 2 | **Firm Admin Login & Dashboard** | `/login` → `/app/dashboard` (10 KPIs + FY selector + Upcoming Hearings list) → Notification Bell | Confirm static Firm Name/Code badge (NO switcher, `RC-08`), FY April–March default, and no Calendar UI (`RC-04`). |
| 3 | **Shared Directory Search & Auto-Fill** | `/app/shared/clients` → soft dup banner → `/app/clients/:id` (`FA-CL-001` overrides) → `/app/shared/cases` (`isRestricted` toggle) | Confirm gold `GLOBAL / SHARED` marker clarity, `sharingConsent` UX (`H-04`), and field-wise override visual (`L-09`). |
| 4 | **Project, Court Hearing & Cause List** | `/app/projects/:id` (8 tabs) → `/app/hearings` (strict fields) → `/app/cause-list` (print view) → `/app/drafting` | Confirm missing Item No./Stage/Outcome/Time is intended (`RC-02`), Cause List grouping, and Drafting Completion Date note (`C22-02`). |
| 5 | **Invoice GST/RCM/`roundOff` & Receipt Allocation** | `/app/invoices/:id` (unbilled picker, RCM note, `roundOff`, clean PDF) → `/app/client-payments` (`₹0.00` unallocated bar) → `/app/accounting/pnl` | Confirm clean PDF (no QR/signatory/synopsis), RCM display (`C22-03`), dynamic Opening Balance (`RC-05`), and Dual P&L layout. |
| 6 | **16×6 Role Matrix & Staff Restrictions** | `/app/role-templates` (16 `N/A` cells rendered `—`) → `/app/approvals` (disabled self-approve) → Staff `/app/dashboard` (7 KPIs, no `Payment Pay`) | Confirm starter role-template expectations (`D-05`), `D-06` synopsis flow, and zero leakage of finance menus to Staff. |

### E.2 Client Feedback & Change-Request Classification Template

Every comment captured during `DEMO 0` (and subsequent demos) MUST be logged into one of four buckets before entering any sprint:

| Feedback ID | Screen / Route | Client Comment | Classification | Impacted Req / Hold | Owner | Target Phase | Approved? |
|---|---|---|---|---|---|---|---|
| `FB-001` | *(template)* | *(example: rename column label)* | `Must-Fix UX Defect` \| `Approved Visual Tweak` \| `Policy Hold Clarification` \| `Out-of-Scope / Post-v1 Backlog` | `H-*` / `D-*` / `OOS-*` | TBD | TBD | `Pending` |

- **`Must-Fix UX Defect`:** Broken layout, contrast failure, unreadable label, or deviation from locked SRS — fix before `DEMO 1`.
- **`Approved Visual Tweak`:** Minor copy/spacing refinement within locked scope & palette.
- **`Policy Hold Clarification`:** Answers an existing `H-*`/`D-*` hold — update `01-project-baseline.md` & RTM before coding.
- **`Out-of-Scope / Post-v1 Backlog`:** Violates `OOS-01`–`OOS-19` — **do NOT enter sprint backlog** without formal Change Request & impact assessment.

---

## Section F — Phase 005 Acceptance Gate & Sign-Off Block

> Phase `P005` exit gate (Roadmap p.14): *"Client approves navigation and main user journeys; prototype is explicitly labelled non-production."*  
> **Delivery Note:** To keep the repository clean (`RC-09`), the live clickable React + Tailwind CSS 4-panel shell driven by this spec is materialized inside `client/` during Phases `P007`–`P010` (`DEMO 1`), avoiding throwaway HTML files.

| # | Approver Role | Sign-Off Scope | Status | Date |
|---:|---|---|---|---|
| 1 | **Product Owner (Client)** | Navigation trees across 4 panels, 12 core screen specs, strict exclusions (`OOS-01`–`OOS-19`), `DEMO 0` walkthrough script & non-production label | `Pending Review` | `2026-12-29` |
| 2 | **Firm Admin Representative** | Static Firm Badge (`RC-08`), FY selector, Hearing/Cause List/Expense/Invoice/Receipt/16×6 Matrix ergonomics | `Pending Review` | `2026-12-29` |
| 3 | **UX / Development Lead** | 8 exact color tokens + contrast compliance, 6 UI states, 4 Tailwind breakpoints, WCAG 2.1 AA keyboard flows, readiness for `P006` ADRs | `Prepared — Ready for Review` | `2026-12-29` |
