# Personas, Access Matrix & Critical Security Journeys (Phase 004)

> **System:** Multi-Firm Law Firm Management System & Legal Accounting ERP  
> **Phase Executed:** `P004` — Personas, Access Matrix & User Journeys (Sub-phases `004.1` – `004.4`)  
> **Baseline Reference:** [01-project-baseline.md](file:///c:/Users/inoce/Desktop/new%20project/docs/01-project-baseline.md)  
> **RTM & 44-Collection Map:** [02-requirement-traceability-matrix.md](file:///c:/Users/inoce/Desktop/new%20project/docs/02-requirement-traceability-matrix.md)  
> **Business Processes & State Machines:** [03-business-processes-and-state-machines.md](file:///c:/Users/inoce/Desktop/new%20project/docs/03-business-processes-and-state-machines.md)  
> **Governance Tracker:** [phase-tracker.md](file:///c:/Users/inoce/Desktop/new%20project/docs/phase-tracker.md)  
> **Version / Date:** `v1.0` | `2026-12-29`  
> **Status:** `In Review` (Ready for Product Owner, Firm Admin Rep., and Security/Tech Lead review prior to Phase `P005`)

> [!IMPORTANT]
> **Governing Policy Holds Referenced (No Silent Overrides)**
> - **`D-05` (Starter Role-Template Defaults):** The 5 role-template permission tables in Section B.3 are **least-privilege starter defaults** subject to Firm Admin customization and formal `D-05` sign-off — not immutable client-locked assignments.
> - **`D-06` (Client Synopsis Approval Mandatory Flag):** `COURT_TRANSACTIONS:APPROVE` stays enabled as a configurable toggle supporting the `draft -> pendingApproval -> approved` workflow until `D-06` confirms whether mandatory approval applies to all firms.
> - **`RC-08` (No Multi-Firm Switcher):** Top workspace header renders a static **Firm Name / Firm Code Badge** — zero dropdown firm switcher.

---

## Section A — Four Panel Personas, Exact Dashboards & Cross-Firm Boundary Journeys (Sub-phase `004.1`)

All firm dashboards default to the **Current Financial Year (`April – March`)** with a custom date-range switcher (`fromDate` to `toDate`). Every KPI reconciles to canonical server-side queries filtered by tenant, project assignment, RBAC, and sensitive-field flags.

### A.1 Super Admin (`platform_admins` — Platform / Global Governance)

| Attribute | Specification |
|---|---|
| **Login Mechanism** | Dedicated route `/platform/login` (`email + password`, MFA-ready). **Never** attaches or inherits a `firmId` session claim (`AUTH-02`). |
| **Authority Scope** | `GLOBAL` platform governance only (NOT a bypass into tenant-private legal or financial data). |
| **Navigation Modules** | Platform Overview, Firms Registry (Onboard / Activate / Suspend / Archive), Firm Admin Provisioning, Global Reference Masters (direct CRUD & approve), Shared Directory Change Requests Queue, Duplicate Merge & Soft-Archive Tools, Platform Health / Queue / Backup Monitor, Scoped Platform Audit Log. |
| **Dashboard KPIs** | Platform Overview (active/pending/suspended/archived firms, pending global reference & shared change requests, merge/archive history, platform/queue/backup health) + **Optional Firm Financial Summary** *strictly hidden unless `firm_settings.privacyFlags.allowGroupFinanceSummary === true` (`RC-06`)*. When opted in, renders **aggregated summary figures only** — never underlying client/counsel/project/strategy rows (`TEN-008`, `TEN-009`). |
| **Prohibited Actions** | Cannot open firm-private `projects`, `court_transactions`, `internalSynopsis`, `counsel_profiles`, `invoices`, `client_payments`, `counsel_payments`, `documents`, or private ledgers without an explicit future exceptional-access audit policy (`H-05`). Cannot operate inside a firm's workspace as a firm user. |

### A.2 Firm Admin (`users.userType = 'firmAdmin'` — Single Firm Full Control)

| Attribute | Specification |
|---|---|
| **Login Mechanism** | Firm-scoped `/login` (`Firm Code + Email/Mobile + Password`). Multiple Firm Admins (partners) allowed per firm with equal authority (`Q2`). Static **Firm Name / Firm Code Badge** in header (`RC-08`). |
| **Authority Scope** | Full access inside **one** `firmId` (`projectScopePolicy = 'allFirmProjects'`). |
| **Navigation Modules** | All 16 canonical modules (subject to `N/A` guards & `RC-07` on global masters), Firm Profile/Settings, Numbering & Approval Flags, Role Templates, User & Staff Management, Project Assignments, Approval Queue, All 16 Firm Reports & Ledgers, Printable Cause List, Documents, In-App Notifications. |
| **Exact 10 KPIs** | 1. **Total Clients** · 2. **Total Counsels** · 3. **Total Projects** · 4. **Active Cases** · 5. **Total Billing** · 6. **Total Payment Received** · 7. **Total Pending Client Payments** · 8. **Total Counsel Payables** · 9. **Total Expenses** · 10. **Project-wise Profit/Loss (Accrual & Cash)**. |
| **Prohibited Actions** | Cannot access any other firm's private data. Cannot directly edit/delete global `SHARED_DIRECTORY` or `global_reference_masters` records (submits Change Requests only — `RC-07`). **Cannot self-approve own entries (`decidedBy !== requestedBy`, `L-11`).** Cannot edit/hard-delete finalized invoices, posted receipts/payouts, or posted journals. |

### A.3 User (`users.userType = 'user'` — Associate / Case Manager)

| Attribute | Specification |
|---|---|
| **Login Mechanism** | Firm-scoped `/login` (`Firm Code + Email/Mobile + Password`). Static Firm Badge (`RC-08`). |
| **Authority Scope** | **Assigned projects only** (`project_assignments` where `unassignedAt == null`) + single Role Template + individual overrides + field-visibility flags. |
| **Navigation Modules** | Dashboard, Shared Directory (Search / View / Add), Client Master (perm), Counsel Master (perm), Assigned Projects, Court Transactions, Counsel Transactions (Conferences), Drafting, Internal Activities, Expenses, Documents, Cause List, Upcoming Hearings, up to 11 Assigned Reports, authorized Billing/Payment screens (if granted), In-App Notifications. |
| **Exact 8 KPIs** | 1. **Total Assigned Projects** · 2. **Active Cases** · 3. **Recent Court Transactions** · 4. **Upcoming Hearing Dates** · 5. **Pending Activities** · 6. **Recent Drafting Work** · 7. **Project-wise Work Summary** · 8. **Payment Status Overview** *(displayed **ONLY** if finance/payment permission & sensitive field flag are granted)*. |
| **Prohibited Actions** | Zero access to **`USER_STAFF_MANAGEMENT`** (hard panel ceiling). Zero access to unassigned projects (`TEN-007`). Cannot edit/delete existing global Shared Directory records directly. Cannot self-approve own records. Cannot see sensitive fields (`internalSynopsis`, `billingTotals`, `projectProfitLoss`, `counselFees`, masked tax/bank) when flag is `false`. |

### A.4 Staff (`users.userType = 'staff'` — Court Clerk / Operational Entry)

| Attribute | Specification |
|---|---|
| **Login Mechanism** | Firm-scoped `/login` (`Firm Code + Email/Mobile + Password`). Static Firm Badge (`RC-08`). |
| **Authority Scope** | **Assigned projects only** (`project_assignments` where `unassignedAt == null`) + operational entry permissions. |
| **Navigation Modules** | Dashboard, Shared Directory (Search / View / Add), Assigned Projects (view), Court Transactions (entry), Counsel Transactions / Conferences (entry), Drafting (task updates), Internal Activities (entry), Expenses (entry), Documents (upload/view per perm), Printable Cause List, Upcoming Hearings, up to 9 Assigned Operational Reports, `Payment Receive` *(ONLY if explicitly authorized)*, In-App Notifications. |
| **Exact 7 KPIs** | 1. **Assigned Projects** · 2. **Today's Court Activities** · 3. **Upcoming Hearing Details** · 4. **Pending Entries** · 5. **Recent Transactions** · 6. **Drafting Tasks** · 7. **Daily Work Summary**. |
| **Prohibited Actions** | **`PAYMENT_PAY` (to Counsel) is BLOCKED by default and enforced as a hard Staff panel ceiling** (`RBAC-005`). **`USER_STAFF_MANAGEMENT`** blocked. **`internalSynopsis` and financial sensitive fields hidden by default.** Zero access to unassigned projects. Cannot edit/delete existing global Shared Directory records directly. Cannot self-approve. |

### A.5 Cross-Firm Boundary Journey (Same Person in Firm A & Firm B)

1. Advocate/Clerk `meera@chambers.in` (`+91-98XXXXXXXX`) is invited by **Firm A** (`firmCode: "FIRMA"`) and independently by **Firm B** (`firmCode: "FIRMB"`).
2. Database stores **two completely separate `users` documents**: `{ firmId: FirmA, normalizedEmail: "meera@chambers.in" }` and `{ firmId: FirmB, normalizedEmail: "meera@chambers.in" }` (`L-07`). Password hashes, `roleTemplateId`, `permissionOverrides`, `fieldVisibility`, and `login_sessions` are completely independent.
3. To work in Firm A, Meera logs in with `FIRMA + meera@chambers.in + PasswordA`. Header shows static **`Firm A · FIRMA`** badge (`RC-08`) — **no switcher dropdown exists**.
4. To work in Firm B, Meera signs out (or opens a separate isolated browser session) and logs in with `FIRMB + meera@chambers.in + PasswordB`. Header shows static **`Firm B · FIRMB`** badge.
5. Zero Firm A private client profiles, projects, hearings, counsels, fees, invoices, receipts, documents, or notification alerts ever appear while authenticated in Firm B.
6. In the Shared Directory:
   - Firm A's client with `sharingConsent=true` appears in Firm B search as **basic identity only** (zero private profile/history/override/project existence hint).
   - Firm A's client with `sharingConsent=false` returns **zero results and zero count/exists leak** in Firm B.
   - Firm A's `isRestricted=true` Shared Case is **excluded** from Firm B's Global Shared Search.

---

## Section B — Canonical 16 Modules × 6 Actions Truth Table & Admin Configuration Journey (Sub-phase `004.2`)

### B.1 Locked Canonical Module & Action Codes

For exact parity across `server/src/constants/permissions.ts` and `client/src/config/permissions.ts` (once scaffolded in Phase `P007`):

- **6 Action Codes:** `VIEW`, `ADD`, `EDIT`, `DELETE`, `APPROVE`, `EXPORT`
- **16 Module Codes:** `FIRM_MASTER`, `SHARED_DIRECTORY`, `CLIENT_MASTER`, `COUNSEL_MASTER`, `PROJECT_MASTER`, `COURT_TRANSACTIONS`, `COUNSEL_TRANSACTIONS`, `DRAFTING`, `EXPENSES`, `CLIENT_BILLING`, `COUNSEL_PAYMENTS`, `PAYMENT_RECEIVE`, `PAYMENT_PAY`, `REPORTS_LEDGERS`, `USER_STAFF_MANAGEMENT`, `DOCUMENTS`

### B.2 Exact 16 × 6 Applicability Truth Table (96 Cells: **80 Toggle** · **16 `N/A`**)

`T` = Configurable `Toggle` (`true`/`false`) · **`N/A`** = Hidden in UI **and** hard-denied by backend (`403 ACTION_NOT_APPLICABLE`, `RBAC-006`).

| # | Module Code | Display Name | `VIEW` | `ADD` | `EDIT` | `DELETE` | `APPROVE` | `EXPORT` | Applicability / `N/A` Rationale |
|---:|---|---|---|---|---|---|---|---|---|
| 1 | `FIRM_MASTER` | Firm Master | `T` | `N/A` | `T` | `N/A` | `N/A` | `T` | 1 firm profile created by Super Admin (`ADD`/`DELETE`/`APPROVE` N/A). |
| 2 | `SHARED_DIRECTORY` | Shared Directory | `T` | `T` | `N/A` | `N/A` | `N/A` | `T` | Global edits/archives/approvals belong solely to Super Admin (`RC-07`); Firm Admin submits Change Request via `VIEW` + admin ceiling. |
| 3 | `CLIENT_MASTER` | Client Master | `T` | `T` | `T` | `T` | `N/A` | `T` | Firm-private client profile & overrides; no approval workflow (`APPROVE` N/A). |
| 4 | `COUNSEL_MASTER` | Counsel Master | `T` | `T` | `T` | `T` | `T` | `T` | `APPROVE` governs Counsel Fee Override approval (`C22-05`, default ON). |
| 5 | `PROJECT_MASTER` | Project Master | `T` | `T` | `T` | `T` | `N/A` | `T` | Project lifecycle governed by status permissions (`APPROVE` N/A). |
| 6 | `COURT_TRANSACTIONS` | Court Transactions | `T` | `T` | `T` | `T` | `T` | `T` | `APPROVE` governs Client Synopsis approval (`D-06`: `draft -> pendingApproval -> approved`). |
| 7 | `COUNSEL_TRANSACTIONS` | Counsel Transactions | `T` | `T` | `T` | `T` | `N/A` | `T` | Conferences have no separate approval gate (fee overrides use `COUNSEL_MASTER:APPROVE`). |
| 8 | `DRAFTING` | Drafting | `T` | `T` | `T` | `T` | `N/A` | `T` | Workflow states (`assigned..filed`) managed by authorized users (`APPROVE` N/A). |
| 9 | `EXPENSES` | Expenses | `T` | `T` | `T` | `T` | `T` | `T` | `APPROVE` active **only** when `firm_settings.approvalFlags.expenseRequiresApproval === true` (`RC-01`, default OFF). |
| 10 | `CLIENT_BILLING` | Client Billing | `T` | `T` | `T` | `T` | `T` | `T` | `APPROVE` covers Invoice Finalization & Credit Notes (`C22-05`, default ON); `EDIT`/`DELETE` draft-only. |
| 11 | `COUNSEL_PAYMENTS` | Counsel Payments | `T` | `T` | `T` | `T` | `T` | `T` | `APPROVE` covers counsel payable adjustments/reversals; `EDIT`/`DELETE` draft-only. |
| 12 | `PAYMENT_RECEIVE` | Payment Receive | `T` | `T` | `T` | `T` | `T` | `T` | `APPROVE` covers receipt refund/reversal/adjustment approval; `EDIT`/`DELETE` draft-only. |
| 13 | `PAYMENT_PAY` | Payment Pay | `T` | `T` | `T` | `T` | `T` | `T` | `APPROVE` covers payout approval/reversal; **hard-blocked for `staff` panel**. |
| 14 | `REPORTS_LEDGERS` | Reports & Ledgers | `T` | `N/A` | `N/A` | `N/A` | `N/A` | `T` | Read/export-only analytical surfaces (`ADD`/`EDIT`/`DELETE`/`APPROVE` N/A). |
| 15 | `USER_STAFF_MANAGEMENT` | User & Staff Management | `T` | `T` | `T` | `T` | `N/A` | `T` | Restricted to `firmAdmin` panel ceiling; no approval workflow (`APPROVE` N/A). |
| 16 | `DOCUMENTS` | Documents | `T` | `T` | `T` | `T` | `N/A` | `T` | `EDIT` = metadata/visibility toggle; `DELETE` = soft-archive (versions immutable); `EXPORT` = download/print. |

### B.3 Least-Privilege Starter Role Template Matrix *(Tagged `D-05` Starter Defaults)*

> [!NOTE]
> These values are **least-privilege starter seed recommendations** only (`D-05`). Firm Admin can customize templates per firm inside `role_templates`, **never** exceeding panel hard ceilings (`N/A`, `USER_STAFF_MANAGEMENT`, `PAYMENT_PAY` for `staff`). Shorthand: `V`=`VIEW`, `A`=`ADD`, `E`=`EDIT`, `D`=`DELETE`, `P`=`APPROVE`, `X`=`EXPORT`, `—`=all `false`.

| Module Code | `Firm Admin` (`firmAdmin`) | `Senior Associate` (`user`) | `Junior Associate` (`user`) | `Accountant` (`user`) | `Court Clerk` (`staff`) |
|---|---|---|---|---|---|
| `FIRM_MASTER` | `V,E,X` | `—` | `—` | `V` | `—` |
| `SHARED_DIRECTORY` | `V,A,X` | `V,A` | `V,A` | `V` | `V,A` |
| `CLIENT_MASTER` | `V,A,E,D,X` | `V` | `V` | `V,X` | `V` |
| `COUNSEL_MASTER` | `V,A,E,D,P,X` | `V` | `V` | `V,X` | `V` |
| `PROJECT_MASTER` | `V,A,E,D,X` | `V,E` *(assigned)* | `V` *(assigned)* | `V` *(assigned)* | `V` *(assigned)* |
| `COURT_TRANSACTIONS` | `V,A,E,D,P,X` | `V,A,E,P,X` | `V,A` *(creator edit `L-08`)* | `V` | `V,A` *(creator edit `L-08`)* |
| `COUNSEL_TRANSACTIONS` | `V,A,E,D,X` | `V,A,E,X` | `V,A` | `V` | `V,A` |
| `DRAFTING` | `V,A,E,D,X` | `V,A,E,X` | `V,A` | `V` | `V,A` |
| `EXPENSES` | `V,A,E,D,P,X` | `V,A` | `V,A` | `V,A,E,X` | `V,A` |
| `CLIENT_BILLING` | `V,A,E,D,P,X` | `V` *(if field flag ON)* | `—` | `V,A,E,X` | `—` |
| `COUNSEL_PAYMENTS` | `V,A,E,D,P,X` | `—` | `—` | `V,A,E,X` | `—` |
| `PAYMENT_RECEIVE` | `V,A,E,D,P,X` | `—` | `—` | `V,A,X` | `—` *(opt-in by FA)* |
| `PAYMENT_PAY` | `V,A,E,D,P,X` | `—` | `—` | `V,A,X` | **`—` (Hard Block)** |
| `REPORTS_LEDGERS` | `V,X` | `V,X` *(11 assigned)* | `V` *(assigned)* | `V,X` *(finance)* | `V` *(9 ops assigned)* |
| `USER_STAFF_MANAGEMENT` | `V,A,E,D,X` | **`—` (Hard Block)** | **`—` (Hard Block)** | **`—` (Hard Block)** | **`—` (Hard Block)** |
| `DOCUMENTS` | `V,A,E,D,X` | `V,A,E,X` | `V,A,X` | `V,A,X` | `V,A,X` |

**Starter `fieldVisibility` Defaults (`D-05`):**
- `Firm Admin`: all 6 `true`
- `Senior Associate`: `canViewInternalSynopsis=true`; others `false` (FA toggles as needed)
- `Junior Associate`: `canViewInternalSynopsis=true` (optional); others `false`
- `Accountant`: `canViewBillingTotals=true`, `canViewProjectProfitLoss=true`, `canViewCounselFees=true`, `canViewTaxAndBankDetails=true`; `canViewInternalSynopsis=false`, `canViewAuditDiffs=false`
- `Court Clerk` (`staff`): all 6 `false` by default

### B.4 Firm Admin Matrix Configuration Journey

1. Firm Admin navigates to **Settings → Role Templates** (`USER_STAFF_MANAGEMENT:VIEW`).
2. Creates or edits a `role_templates` doc (`name`, `projectScopePolicy`, 16×6 toggles — `N/A` cells rendered non-interactive & excluded from writes). API validates exact 16 keys and rejects `N/A === true`.
3. Opens **Users & Staff** → creates/edits user → selects **exactly 1** `roleTemplateId` (`RBAC-001`).
4. Optionally applies per-user `permissionOverrides` (allow/deny diff on top of template) and sets the 6 `fieldVisibility` booleans.
5. Assigns specific projects via `project_assignments` (`assignedAt` = now).
6. Save executes atomically: persists update, **increments `authzVersion`** on affected `users` (so active sessions re-evaluate immediately without stale cached grants), and appends redacted old-vs-new diff to `audit_events`.

---

## Section C — 9-Step Deterministic Permission, Scope & Field-Redaction Engine (Sub-phase `004.3`)

Every private Express 5 route, aggregation, PDF/Excel worker, and document-download endpoint **MUST** execute these 9 steps in exact order (never trusting frontend visibility):

```text
Step 1: Auth & Active Checks      -> Verify session; reject if user.status !== 'active' OR firm.status !== 'active' (401/403).
Step 2: Panel Hard-Boundary Check -> Block platform_admins on firm ops routes; block non-firmAdmin on USER_STAFF_MANAGEMENT
                                     & platform routes; hard-block userType === 'staff' on PAYMENT_PAY (RBAC-005).
Step 3: Single Role Template Load -> Load EXACTLY 1 role_templates doc by { _id: user.roleTemplateId, firmId }.
                                     Reject missing or multiple template links (RBAC-001).
Step 4: Applicability (N/A) Guard -> If APPLICABILITY[module][action] === 'N/A', return 403 ACTION_NOT_APPLICABLE (RBAC-006).
Step 5: User Override Precedence  -> override === false  -> DENY (explicit deny always wins, RBAC-002).
                                     override === true   -> GRANT only within panel ceiling (never elevates N/A, SA,
                                                            cross-firm, self-approval, unassigned project,
                                                            USER_STAFF_MANAGEMENT, or staff PAYMENT_PAY).
                                     override === null   -> use roleTemplate.permissions[module][action].
Step 6: Mandatory Tenant Scope    -> Inject session.firmId into every query/write; ignore/reject client firmId/createdBy/approvedBy.
Step 7: Assigned-Project Scope    -> If projectScopePolicy === 'assignedOnly' (all user/staff), intersect with active
                                     project_assignments (firmId + userId + unassignedAt: null). Applies to lists, details,
                                     search, timelines, docs, notifications, reports & exports (TEN-007).
Step 8: Sensitive Field Redaction -> Apply server-side projection/redaction for all 6 fieldVisibility groups BEFORE JSON/PDF/XLSX
                                     serialization (RBAC-007).
Step 9: Workflow State & Ownership-> Apply record-level rules:
                                     - Creator Edit Exception (L-08 / RBAC-003): creator edits own draft/unapproved entry
                                       even when general EDIT === false, until approved or invoice-locked.
                                     - Self-Approval Block (L-11 / RBAC-004): decidedBy !== requestedBy always.
                                     - Immutability Lock: finalized invoices, posted payments/journals, approved entries immutable.
```

### Clarifying `Staff` `PAYMENT_PAY` Policy (`RBAC-005`)

To keep zero ambiguity across SRS Part 2.4 / App. A Sec. 4.2 (`No (Blocked)`) and ERD Ch. 8.2 (*"may never grant ... payment-pay to a blocked Staff role"*): **`PAYMENT_PAY` is enforced as a hard panel ceiling for `userType === 'staff'`**. Even a user-level override `true` is rejected (`403 PANEL_CEILING_DENIED`) for `staff`. To allow a trusted clerk to disburse counsel payouts, Firm Admin must explicitly elevate the account to `userType = 'user'` (with an audited role change) or grant via a dedicated Change Request.

### Six Sensitive-Field Redaction Groups (Step 8)

| Flag (`users.fieldVisibility.*`) | Redacted / Masked Fields & Surfaces | Behavior When `false` |
|---|---|---|
| `canViewInternalSynopsis` | `projects.internalSynopsis`, `court_transactions.internalSynopsis`, `conferences.internalSynopsis`, `internal_activities.summary` (timeline/exports) | Key **omitted** server-side from JSON, PDF, and Excel exports. |
| `canViewBillingTotals` | `invoices.taxableSubtotal`, `invoiceTotal`, `roundOff`, client billing KPIs, `billable_activities.billableAmount` | Key **omitted** from responses, KPIs, and exports. |
| `canViewProjectProfitLoss` | Accrual P&L, Cash P&L, Project Surplus/Loss report, profitability columns on Project Ledger & Dashboard KPI #10 | Route returns `403` (for P&L endpoints) or omits P&L fields in composite views. |
| `canViewCounselFees` | `counsel_fee_versions`, `drafting_activities.feeSnapshot`, `billable_activities.counselPayableAmount`, `counsel_payments` totals | Key **omitted** from JSON, timeline, PDF, and Excel exports. |
| `canViewTaxAndBankDetails` | `client_profiles.pan`, `client_profiles.gstin`, `firm_settings.bankAccount.accountNumber`, `firm_settings.gstRegistration` | Returned masked (e.g., `XXXXXX1234`) or omitted; never logged. |
| `canViewAuditDiffs` | `audit_events.changedFields` before/after snapshots | Route returns `403` for non-Admin/non-Security users; passwords/tokens/bank secrets/IP/device are **never** stored. |

### Locked TypeScript Authorization Contract (For Phase `P017` – `P018`)

```ts
export type PanelType = 'superAdmin' | 'firmAdmin' | 'user' | 'staff';

export type PermissionAction = 'VIEW' | 'ADD' | 'EDIT' | 'DELETE' | 'APPROVE' | 'EXPORT';

export type ModuleCode =
  | 'FIRM_MASTER' | 'SHARED_DIRECTORY' | 'CLIENT_MASTER' | 'COUNSEL_MASTER'
  | 'PROJECT_MASTER' | 'COURT_TRANSACTIONS' | 'COUNSEL_TRANSACTIONS' | 'DRAFTING'
  | 'EXPENSES' | 'CLIENT_BILLING' | 'COUNSEL_PAYMENTS' | 'PAYMENT_RECEIVE'
  | 'PAYMENT_PAY' | 'REPORTS_LEDGERS' | 'USER_STAFF_MANAGEMENT' | 'DOCUMENTS';

export type PermissionCell = boolean | 'N/A';
export type PermissionMatrix = Record<ModuleCode, Record<PermissionAction, PermissionCell>>;
export type PermissionOverrides = Partial<Record<ModuleCode, Partial<Record<PermissionAction, boolean>>>>;

export interface FieldVisibilityFlags {
  canViewInternalSynopsis: boolean;
  canViewBillingTotals: boolean;
  canViewProjectProfitLoss: boolean;
  canViewCounselFees: boolean;
  canViewTaxAndBankDetails: boolean;
  canViewAuditDiffs: boolean;
}

export interface AuthContext {
  userId: string;                 // ObjectId string
  firmId: string | null;          // null ONLY for superAdmin (platform_admins)
  panel: PanelType;
  roleTemplateId: string | null;  // single template; null ONLY for superAdmin
  projectScopePolicy: 'assignedOnly' | 'allFirmProjects';
  authzVersion: number;
  fieldVisibility: FieldVisibilityFlags;
}

export interface EvaluationInput {
  ctx: AuthContext;
  module: ModuleCode;
  action: PermissionAction;
  templatePermissions: PermissionMatrix;
  userOverrides: PermissionOverrides;
  recordMeta?: {
    projectId?: string;
    createdBy?: string;
    isApproved?: boolean;
    isInvoiceLocked?: boolean;
    isImmutablePosted?: boolean;
    requestedBy?: string; // for APPROVE self-approval check
  };
  activeAssignedProjectIds?: Set<string>;
}

export interface EvaluationResult {
  allowed: boolean;
  reasonCode:
    | 'ALLOWED' | 'ALLOWED_CREATOR_EDIT'
    | 'ACTION_NOT_APPLICABLE' | 'PANEL_CEILING_DENIED' | 'EXPLICIT_DENY'
    | 'TEMPLATE_DENIED' | 'UNASSIGNED_PROJECT' | 'SELF_APPROVAL_FORBIDDEN'
    | 'RECORD_LOCKED' | 'MISSING_ROLE_TEMPLATE';
}

export declare function evaluatePermission(input: EvaluationInput): EvaluationResult;
export declare function redactSensitiveFields<T>(payload: T, flags: FieldVisibilityFlags, surface: string): Partial<T>;
```

---

## Section D — End-to-End Critical Security & Access User Journeys (Sub-phase `004.4`)

| # | Journey | Actor | Preconditions | UI Behavior | API Request | Server Enforcement Steps | Expected Outcome | Audit Event |
|---:|---|---|---|---|---|---|---|---|
| 1 | **Creator Edit Exception (`L-08` / `RBAC-003`)** | Court Clerk (`staff`) | `COURT_TRANSACTIONS:EDIT = false`; Clerk created Hearing H1 (draft, unapproved, unlocked) and colleague created H2. | Edit icon shown on **H1** only (hidden on H2 and on locked H3). | `PATCH /api/v1/court-transactions/:id` | Steps 1–7 pass; Step 9 checks `createdBy === userId && !isApproved && !isInvoiceLocked` → `ALLOWED_CREATOR_EDIT`. Colleague H2 → `403`. Locked/approved H3 → `409 RECORD_LOCKED`. | H1 updates cleanly; H2 denied (`403`); H3 denied (`409`). | `update` on H1 (`changedFields` redacted); `denied` on H2/H3. |
| 2 | **Creator Cannot Self-Approve (`L-11` / `RBAC-004`)** | Firm Admin (or auth. User) | Submits Invoice `I1` (or Fee Override / Expense when ON / Credit Note / Adjustment) creating `approvals` row with `requestedBy = actor`. | `Approve` button disabled with tooltip *"Creator cannot approve own request"*. | `POST /api/v1/approvals/:id/decide` (`decision: "approved"`) | Steps 1–8 pass; Step 9 checks `approval.requestedBy !== session.userId` → **fails** (`403 SELF_APPROVAL_FORBIDDEN`). | Another authorized approver/partner must decide. | `approveAttemptDenied` logged (`reasonCode: SELF_APPROVAL_FORBIDDEN`). |
| 3 | **Staff `Payment Pay` Default Block (`RBAC-005`)** | Court Clerk (`staff`) | Active assigned project with counsel payable balance; even if bogus override `{ PAYMENT_PAY: { ADD: true } }` exists. | `Payment Pay` menu item completely absent; direct URL route shows `403 Access Denied`. | `POST /api/v1/counsel-payments` | Step 2 enforces `staff` hard ceiling on `PAYMENT_PAY` → `403 PANEL_CEILING_DENIED`. | Zero payout record or journal created. | `permissionDenied` logged (`PANEL_CEILING_DENIED`). |
| 4 | **Assigned-Project Filtering & Unassignment (`TEN-007`)** | Associate (`user`) | Assigned to Project A (`unassignedAt: null`); NOT assigned to Project B (same firm). | Project B invisible in list, search, reports, KPIs, and Cause List. | `GET /api/v1/projects/:idB`, `GET /api/v1/documents/:docB/download`, `POST /api/v1/report-exports` (`projectId: B`) | Step 7 intersects every query/worker with active `project_assignments`. After FA unassigns Project A (`unassignedAt = now`, `authzVersion++`), next request for Project A also fails. | `404`/`403` with zero Project B (and post-unassign Project A) data; historical assignment row preserved. | `projectUnassigned` + `accessDenied` logged. |
| 5 | **Sensitive Field Server-Side Redaction (`RBAC-007`)** | Court Clerk (`staff`) | `canViewInternalSynopsis = false`, `canViewCounselFees = false`, `canViewBillingTotals = false`. | Hearing shows `Client Synopsis` only; no Fee/Total/Internal columns. | `GET /api/v1/court-transactions/:id`, `GET /api/v1/projects/:id/timeline`, `POST /api/v1/report-exports` | Step 8 runs `redactSensitiveFields()` in backend DTO serializer **and** export worker before writing JSON/`.xlsx`/PDF. | Keys `internalSynopsis`, `counselPayableAmount`, `feeSnapshot`, `invoiceTotal` are completely **absent** from raw HTTP JSON and exported file. | `exportGenerated` logs requester & redacted scope. |
| 6 | **Cross-Firm Shared Directory & Privacy Isolation (`TEN-003`–`TEN-006`)** | Firm B (`user`) & Authorized Firm C (`user`) | Firm A creates Client `C_shared` (`sharingConsent=true`), Client `C_priv` (`sharingConsent=false`), and Case `K_rest` (`isRestricted=true`, `authorizedFirmIds=[FirmC]`). | Firm B sees `C_shared` with subtle gold `"Shared"` marker (`#B5975A` border/chip with `#172536` text); `C_priv` & `K_rest` never appear. | `GET /api/v1/shared-clients?q=...`, `GET /api/v1/shared-cases?q=...`, `GET /api/v1/shared-cases/:idK` | Query injects privacy & allowlist predicates **before** ranking/counting. Firm B sees basic `C_shared` only, **zero** hits/counts for `C_priv` & `K_rest`. Firm C direct fetch on `K_rest` returns public case metadata only (zero Firm A Project details). | Strict zero cross-firm leakage across search, autocomplete, duplicate warnings, counts, and exports. | `sharedSearch` / `restrictedAccess` audited (zero Firm A leak in Firm B logs). |
| 7 | **Deactivated User & Suspended Firm (`AUTH-01`)** | Staff (`inactive`) or Firm A user (`firm.status = 'suspended'`) | Active session cookie still held in browser when status changes (no forced bulk logout/reassign required). | Next UI action redirects to `/login` with clear message (*"Account inactive"* / *"Firm workspace suspended"*). | Any `GET`/`POST /api/v1/...` | Step 1 checks live `user.status === 'active'` and `platform_firms.status === 'active'` (using short auth cache invalidated on `authzVersion`/status change). | Immediate `401`/`403` (`ACCOUNT_INACTIVE` / `FIRM_SUSPENDED`); historic `createdBy`/`approvedBy` refs preserved intact. | `userDeactivated` / `firmSuspended` + `sessionRejected`. |

---

## Section E — Mandatory Automated Access-Control Test Catalog

Covers all **16** ERD Ch. 16.1 & 16.3 tests (`TEN-001`–`TEN-009`, `RBAC-001`–`RBAC-007`) + **4** Auth/Lifecycle tests (`AUTH-001`–`AUTH-004`) = **20 must-pass automated tests**:

| Test ID | Scenario | Fixture Actor(s) | Target Endpoint(s) | Expected Result / Status | Target Phase |
|---|---|---|---|---|---|
| `TEN-001` | Firm A user queries Firm B project by known `ObjectId` | Firm A `firmAdmin` | `GET /api/v1/projects/:firmBProjectId` | `404` / `403`, zero body leak | `P014`, `P020` |
| `TEN-002` | Firm A user injects Firm B `firmId` in POST body/query | Firm A `user` | `POST /api/v1/expenses` (spoofed `firmId`) | Rejected (`400`/`403`) or stored strictly under Firm A `session.firmId` | `P014`, `P020` |
| `TEN-003` | Firm A searches `shared_clients` (`sharingConsent=true`) | Firm A `user` | `GET /api/v1/shared-clients?q=...` | Basic shared identity only; zero Firm B `client_profiles` | `P023`, `P029` |
| `TEN-004` | Firm B searches Firm A `sharingConsent=false` client | Firm B `user` | `GET /api/v1/shared-clients?q=...` & `/:id` | `[]` (count `0`) / `404`; zero existence side channel | `P025`, `P029` |
| `TEN-005` | Firm B global search for Firm A `isRestricted=true` case | Firm B `user` | `GET /api/v1/shared-cases?q=...` | `[]` (excluded from Global Shared Search) | `P027`, `P029` |
| `TEN-006` | Authorized Firm C fetches Firm A `isRestricted=true` case | Firm C `user` | `GET /api/v1/shared-cases/:id` | `200` allowed public fields only; zero Firm A `projects` | `P027`, `P029` |
| `TEN-007` | User accesses unassigned project (list, detail, doc, export) | Firm A `user` (Proj A only) | `GET /projects/:B`, `/documents/:dB/download`, `/report-exports` | `403`/`404` / omitted from list & export | `P018`, `P092` |
| `TEN-008` | Super Admin views finance summary for opt-out firm | Super Admin | `GET /api/v1/platform/firms/:A/finance-summary` | `403` / hidden (`allowGroupFinanceSummary=false`) | `P089` |
| `TEN-009` | Super Admin views finance summary for opt-in firm | Super Admin | `GET /api/v1/platform/firms/:A/finance-summary` | `200` aggregate summary only; zero client/counsel rows | `P089` |
| `RBAC-001` | Assign missing or multiple Role Templates to a user | Firm A `firmAdmin` | `POST/PATCH /api/v1/users` | `400` validation error (exact 1 template required) | `P017` |
| `RBAC-002` | Explicit user deny override beats template grant | Firm A `user` (override `false`) | `POST /api/v1/expenses` | `403 EXPLICIT_DENY` | `P017` |
| `RBAC-003` | Creator edits own unapproved/unlocked entry (`EDIT=false`) | Firm A `staff` (creator) | `PATCH /api/v1/court-transactions/:own` | `200` allowed; locked/colleague record → `409`/`403` | `P017`, `P050` |
| `RBAC-004` | Creator attempts to self-approve own approval request | Firm A `firmAdmin` (creator) | `POST /api/v1/approvals/:id/decide` | `403 SELF_APPROVAL_FORBIDDEN` | `P050`, `P060` |
| `RBAC-005` | Staff attempts `PAYMENT_PAY` (even with bogus override `true`) | Firm A `staff` | `POST /api/v1/counsel-payments` | `403 PANEL_CEILING_DENIED` | `P017`, `P071` |
| `RBAC-006` | Direct API call to an `N/A` cell (e.g., `REPORTS_LEDGERS:ADD`) | Firm A `firmAdmin` | `POST /api/v1/reports` / role-template write | `403 ACTION_NOT_APPLICABLE` / `400` | `P017`, `P083` |
| `RBAC-007` | Sensitive field flag `false` strips keys from API & export | Firm A `staff` | `GET /court-transactions/:id`, `/report-exports` | Redacted keys absent from JSON, PDF, `.xlsx` | `P017`, `P041`, `P087` |
| `AUTH-001` | Same email/mobile logs into Firm A & Firm B independently | Firm A & B `user` | `POST /api/v1/auth/login` | Both succeed with isolated `firmId` & sessions (`L-07`) | `P016`, `P020` |
| `AUTH-002` | Duplicate email inside same firm | Firm A `firmAdmin` | `POST /api/v1/users` | `409 Conflict` | `P016` |
| `AUTH-003` | Deactivated user / suspended firm calls API with old cookie | Inactive user / Firm A | Any protected route | `401`/`403` (`ACCOUNT_INACTIVE`/`FIRM_SUSPENDED`) | `P013`, `P015` |
| `AUTH-004` | Super Admin token hits firm-private route & vice versa | Super Admin / Firm A `firmAdmin` | `GET /api/v1/projects` / `/platform/firms` | `403` strict authority separation | `P015`, `P089` |

---

## Section F — Phase 004 Acceptance Gate & Sign-Off Block

> Phase `P004` exit gate (Roadmap p.14): *"Role/action truth table approved; no panel has undocumented access."*

| # | Approver Role | Sign-Off Scope | Status | Date |
|---:|---|---|---|---|
| 1 | **Product Owner (Client)** | 4-panel personas, KPI counts (10/8/7 + opt-in SA summary), 16×6 Toggle/`N/A` matrix, `D-05`/`D-06` holds | `Pending Review` | `2026-12-29` |
| 2 | **Firm Admin Representative** | Starter role-template matrix (`D-05`), override workflow, `authzVersion` refresh, creator-edit & self-approval rules | `Pending Review` | `2026-12-29` |
| 3 | **Security / Technical Lead** | 9-step evaluation pipeline, `Staff` `PAYMENT_PAY` hard ceiling (`RBAC-005`), 6 redaction groups, TypeScript contract, 20 must-pass tests | `Prepared — Ready for Review` | `2026-12-29` |
