# Solution Architecture, Clean MVC Blueprint & ADR Specification (Phase 006)

> **System:** Multi-Firm Law Firm Management System & Legal Accounting ERP  
> **Phase Executed:** `P006` — Solution Architecture & ADR Sign-Off (Milestone `M1` Kickoff, Sub-phases `006.1` – `006.4`)  
> **Baseline Reference:** [01-project-baseline.md](file:///c:/Users/inoce/Desktop/new%20project/docs/01-project-baseline.md)  
> **RTM & 46-Collection Map:** [02-requirement-traceability-matrix.md](file:///c:/Users/inoce/Desktop/new%20project/docs/02-requirement-traceability-matrix.md)  
> **Processes & State Machines:** [03-business-processes-and-state-machines.md](file:///c:/Users/inoce/Desktop/new%20project/docs/03-business-processes-and-state-machines.md)  
> **Access Matrix & Journeys:** [04-personas-access-matrix-and-journeys.md](file:///c:/Users/inoce/Desktop/new%20project/docs/04-personas-access-matrix-and-journeys.md)  
> **IA & UI Spec:** [05-information-architecture-and-ui-spec.md](file:///c:/Users/inoce/Desktop/new%20project/docs/05-information-architecture-and-ui-spec.md)  
> **Governance Tracker:** [phase-tracker.md](file:///c:/Users/inoce/Desktop/new%20project/docs/phase-tracker.md)  
> **Version / Date:** `v1.2` (Pre-P012 Schema Lock + Finalized Tech Stack Sync) | `2026-12-30`  
> **Status:** `In Review` (Frozen architecture — 46-collection baseline & finalized tech stack — ready for `P008`+ / `P012` implementation)

---

## Section A — Frozen Technology Stack & Dependency Policy (Sub-phase `006.1`)

| Layer | Locked Technology | Responsibility | Strict Rules |
|---|---|---|---|
| **Frontend Core** | `React 19` + `TypeScript` (strict) + `Vite` | Single-page web app for all 4 panels (`Super Admin`, `Firm Admin`, `User`, `Staff`) | Enable `strict: true`, `noUncheckedIndexedAccess: true`, and `exactOptionalPropertyTypes` where practical. Never connect directly to MongoDB or object storage. |
| **Styling & UI Primitives** | `Tailwind CSS` + `shadcn/ui` (`Radix UI` primitives) + `Lucide React` | Design system & accessible primitives mapped strictly to `client/src/styles/tokens.css` | Every `shadcn/ui` CSS variable and component MUST map strictly to the 8 locked `System_UI_Color_Palette` hex tokens (`#172536`, `#24364A`, `#F5F3EE`, `#FFFFFF`, `#B5975A`, `#8995A2`, `#65717F`, `#E4E7E9`). **Zero** MUI, Bootstrap, or mixed UI kits. |
| **Routing & Server State** | `React Router` + `TanStack Query` + `TanStack Table` | Panel layouts, route guards, API caching & invalidation, dense legal/financial tables | UI route guards improve UX only; Express backend remains authoritative. |
| **Client UI State** | `Zustand` *(optional)* | Ephemeral client UI state only (sidebar collapse, drawers, modals) | Server state stays strictly in `TanStack Query`. `firmId` and RBAC permissions are **NEVER** trusted from client store. |
| **Forms, Validation & HTTP** | `React Hook Form` + `Zod` · `Axios` | Typed forms & HTTP client | `Axios` attaches `withCredentials: true`, `X-Request-Id` / `Idempotency-Key`, and centralized `401` refresh interceptor. |
| **Dates & Charts** | `date-fns` · `Recharts` *(optional, Phase `P083`+)* | Indian FY (April–March) display formatting; Role Dashboards & Dual P&L charts | `date-fns` MUST strictly obey the `Asia/Kolkata` Date-Only (`YYYY-MM-DD`) zero-timezone-shift contract. Charts use primary Navy `#172536`, highlight/comparison Gold `#B5975A`, calm light canvas. |
| **Backend Core** | `Node.js` Active LTS (`26`) + `Express 5` + `TypeScript` (strict) + `tsx` | Versioned REST `/api/v1` modular monolith; `tsx` dev runner & seed scripts | Pinned in `.nvmrc` (`26`) and `engines`. No microservices in v1. |
| **Database & ODM** | `MongoDB Atlas` (cloud, India `ap-south-1`, native replica set) + `Mongoose ODM` | Operational source of truth; 46 logical collections | Replica set mandatory for ACID transactions. Pair Mongoose validation with native MongoDB JSON schema validators & explicit compound indexes. Zero early sharding (`3–4` initial, `40+` target). |
| **Exact Money Math (Mandatory)** | `decimal.js` + `server/src/utils/money.ts` + `Schema.Types.Decimal128` | Currency, GST/RCM, TDS, `roundOff`, percentages, multipliers & journals | JS `Number` / BSON `Double` **strictly forbidden** for money, tax, TDS, or billing share math. Serialize as exact decimal strings in JSON. |
| **Validation & OpenAPI** | `Zod` + `@asteasolutions/zod-to-openapi` *(or equivalent schema-first generator)* | Request/response DTO validation & OpenAPI 3.1 spec generation | Single DTO schema source prevents drift between runtime validation and `/api/v1/openapi.json`. |
| **Auth & HTTP Security** | `bcryptjs` · `jsonwebtoken` · `helmet` · `cors` · `cookie-parser` · `express-rate-limit` | Primary password hashing (`bcryptjs`, supersedes `argon2` for zero-friction Windows/cross-platform builds), dual-issuer auth, rotating HttpOnly/Secure/SameSite refresh cookies backed by unified `login_sessions`, CSRF protection, security headers & throttling | Zero plaintext password storage; distinct firm vs. platform issuers; strict CSRF double-submit/Origin check on cookie endpoints. |
| **Structured Logging & Observability (Mandatory)** | `pino` + `pino-http` | Structured JSON logs with `X-Request-Id` / correlation ID | Mandatory redaction of passwords, tokens, cookies, bank account numbers, PAN, and `internalSynopsis`. Zero IP/device fields in business `audit_events` (`OOS-16`). |
| **File Upload & Object Storage** | `multer` · Pluggable `StorageProvider` (`LocalPrivateStorageProvider` dev · `@aws-sdk/client-s3` for **AWS S3 / Cloudflare R2 / MinIO** staging/prod) | Validated uploads & private document storage | `multer` enforces strict file size ceiling, magic-byte MIME verification, extension allow-list, and SHA-256 checksum prior to storage write. Private buckets only under `firms/{firmId}/...` key namespace; zero public buckets; zero bulk ZIP downloads. |
| **PDF & Excel Generation** | **`Playwright` (HTML/CSS → PDF)** · `exceljs` | Branded GST/RCM invoices, receipts, printable cause lists, dynamic ledgers, reports & clean `.xlsx` exports | **`Playwright` supersedes `pdfkit`** for pixel-accurate HTML/CSS branded templates. Headless browser rendering runs inside async worker jobs so API request threads stay non-blocking. |
| **Async Jobs (Mandatory)** | Pluggable `JobQueueProvider` (`InProcessJobQueue` dev · `BullMQ + Redis` staging/prod) | Async PDF/Excel exports, in-app notifications, reconciliation | Queue/Redis is disposable — **never** authoritative for money or permissions. Workers re-verify tenant, user status, RBAC, and field flags inside every handler. |
| **Testing & Code Quality** | `Vitest` · `Supertest` · `React Testing Library` · `Playwright` (E2E) · `ESLint` · `Prettier` | Unit, service tx integration, 2-firm API security, component, and E2E tests | Zero skipped P0 security/financial tests; `lint + typecheck + test + build` required in CI (`P009`–`P010`). |

---

## Section B — Clean `client/` + `server/` MVC Modular-Monolith Architecture (Sub-phase `006.2`)

### B.1 Logical System Architecture Diagram

```mermaid
flowchart TB
  subgraph Client["client/ (React 19 + Vite + TypeScript + Tailwind CSS)"]
    UI["4 Panel Shells\n(Super Admin · Firm Admin · User · Staff)"]
    API["Typed Axios Client\n(withCredentials + Idempotency-Key)"]
    UI --> API
  end

  subgraph Server["server/ (Node.js LTS + Express 5 + TypeScript MVC Modular Monolith)"]
    MW["Middleware Pipeline\nrequestId → helmet/cors → rateLimit → auth →\ntenantContext → rbac → validate → idempotency"]
    CTRL["controllers/ (Thin HTTP Adapters)"]
    SVC["services/ (15 Domain Boundaries + W.E.F. Fee +\nGST/RCM Engine + Accounting Posting Engine)"]
    REPO["repositories/ (Tenant-Scoped firmId Enforcement)"]
    MOD["models/ (46 Mongoose Schemas + Validators + Indexes)"]
    JOBS["jobs/ (Pluggable JobQueueProvider:\nIn-Process Dev / BullMQ+Redis Prod)"]
    LOG["pino Structured Logs\n(Redacted JSON + Slow Query >200ms)"]
    MW --> CTRL --> SVC --> REPO --> MOD
    SVC --> JOBS
    MW -.-> LOG
    SVC -.-> LOG
  end

  subgraph Infra["Persistence & Private Infrastructure (India Region ap-south-1)"]
    DB[("MongoDB Atlas\nReplica Set (ACID)\nSingle Logical DB")]
    OBJ[("Private Object Storage\nLocal Dev / S3-MinIO Prod")]
    REDIS[("Redis\n(Staging/Prod Queue Only)")]
  end

  API -- "HTTPS JSON /api/v1" --> MW
  MOD --> DB
  SVC --> OBJ
  JOBS --> DB
  JOBS --> OBJ
  JOBS --> REDIS
```

### B.2 Frozen Clean MVC Repository Tree (`RC-09` — Zero `apps/` or `packages/` Bloat)

```text
multi-firm-law-firm/
├── .editorconfig
├── .gitignore
├── .nvmrc                          # Pinned Node.js Active LTS (P007)
├── README.md
├── .github/                        # PR templates, CI workflows (P007 / P010)
├── docs/                           # Flat governance & architecture specs (01..06 + tracker + 4 PDFs)
│   ├── 01-project-baseline.md
│   ├── 02-requirement-traceability-matrix.md
│   ├── 03-business-processes-and-state-machines.md
│   ├── 04-personas-access-matrix-and-journeys.md
│   ├── 05-information-architecture-and-ui-spec.md
│   ├── 06-solution-architecture-and-adrs.md
│   └── phase-tracker.md
│
├── client/                         # React 19 + TypeScript + Vite + Tailwind CSS
│   ├── package.json
│   ├── tsconfig.json
│   ├── vite.config.ts
│   ├── index.html
│   └── src/
│       ├── assets/
│       ├── components/             # Button, Card, KpiCard, DataTable, Modal, Badge, SharedScopeMarker, States
│       ├── config/                 # env, constants, canonical 16x6 permission codes
│       ├── context/                # AuthContext, ToastContext, NotificationContext
│       ├── hooks/
│       ├── layouts/                # AuthLayout, SuperAdminLayout, FirmWorkspaceLayout (static Firm Badge)
│       ├── pages/
│       │   ├── auth/               # /login, /platform/login, forgot/reset password
│       │   ├── platform/           # /platform/* (10 Super Admin routes)
│       │   ├── dashboard/          # Role-scoped FY KPI dashboards
│       │   ├── shared/             # Shared Clients, Shared Cases, Change Requests
│       │   ├── clients/            # Firm Client Profiles (FA-CL-001 + overrides)
│       │   ├── counsels/           # Counsel Master + W.E.F. Fee Versions
│       │   ├── projects/           # Project list, wizard & 8-tab workspace
│       │   ├── court/              # Hearings, Cause List print view, Internal Activities, History Views
│       │   ├── conferences/
│       │   ├── drafting/
│       │   ├── expenses/
│       │   ├── documents/
│       │   ├── billing/            # Billable Activities, Invoices, Credit Notes
│       │   ├── payments/           # Client Receipts/Allocations, Counsel Payouts, Refunds
│       │   ├── accounting/         # COA, Journals, Dynamic Ledgers, Dual P&L
│       │   ├── approvals/
│       │   ├── reports/
│       │   └── settings/           # Firm Settings, Users/Staff, 16x6 Matrix, Audit Log
│       ├── routes/                 # Route registry + panel/permission guards
│       ├── services/               # Typed Axios API modules only (no DB imports)
│       ├── styles/                 # tokens.css (8 exact hex vars), index.css
│       ├── types/
│       ├── utils/                  # INR Indian grouping, IST date formatters
│       ├── App.tsx
│       └── main.tsx
│
└── server/                         # Node.js LTS + Express 5 + TypeScript MVC Modular Monolith
    ├── package.json
    ├── tsconfig.json
    ├── .env.example
    ├── src/
    │   ├── config/                 # env.ts (Zod), db.ts, storage.ts, queue.ts, openapi.ts
    │   ├── constants/              # permissions.ts (16x6), enums.ts (linkType, statuses), errorCodes.ts
    │   ├── models/                 # 46 collections: 1 file per collection grouped by 11 ERD domains
    │   │   ├── platform/           # 4: platformFirms, firmSettings, idempotencyRecords, platformAdmins
    │   │   ├── access/             # 3: users, roleTemplates, projectAssignments
    │   │   ├── shared/             # 8: globalReferenceMasters, sharedClients, clientProfiles, sharedCases,
    │   │   │                       #    caseRelatedLinks, sharedChangeRequests, sharedMergeHistory, caseSearchAliases
    │   │   ├── counsel/            # 2: counselProfiles, counselFeeVersions
    │   │   ├── projects/           # 4: projects, projectClients, projectCounsels, projectRelatedLinks
    │   │   ├── activities/         # 4: courtTransactions, conferences, draftingActivities, internalActivities
    │   │   ├── expenses/           # 1: expenses
    │   │   ├── billing/            # 6: billableActivities, invoices, taxRateMasters, creditNotes, clientPayments, clientPaymentAllocations
    │   │   ├── payables/           # 1: counselPayments
    │   │   ├── accounting/         # 6: financialAdjustments, refundReversals, chartOfAccounts, journalEntries, financialPeriods, approvals
    │   │   └── documents-audit/    # 7: documents, documentVersions, auditEvents, notifications,
    │   │                           #    sequenceCounters, loginSessions, reportExportJobs
    │   ├── repositories/           # baseTenantRepository.ts (mandatory firmId) + domain repositories
    │   ├── controllers/            # Thin MVC HTTP adapters only (zero business math / raw DB tx)
    │   ├── services/               # 15 domain services + W.E.F. fee, GST/RCM, RBAC, approval, accounting engines
    │   ├── routes/                 # /api/v1 Express routers
    │   ├── middlewares/            # requestId, auth, tenantContext, rbac, fieldRedaction,
    │   │                           # validate, idempotency, audit, rateLimiter, errorHandler
    │   ├── validations/            # Zod DTO schemas per domain
    │   ├── jobs/                   # pdfJob, excelExportJob, notificationJob, reconciliationJob
    │   ├── utils/                  # money.ts, date.ts (IST/FY), sequence.ts, logger.ts, AppError.ts, pagination.ts
    │   ├── seeds/                  # globalMasters.seed.ts, devTwoFirm.seed.ts (local only)
    │   ├── app.ts                  # Express app factory (testable via Supertest)
    │   └── server.ts               # Bootstrap & graceful shutdown
    └── tests/
        ├── unit/                   # money, GST/RCM, roundOff, W.E.F. fee resolver, RBAC, state machines
        ├── integration/            # Replica-set ACID tx, sequence counters, invoices, receipts, journals
        ├── security/               # 2/3-firm TEN-001..009, RBAC-001..007, AUTH-001..004
        └── helpers/                # Factories, deterministic clock, isolated test DB harness
```

**Model File Naming Convention (46 Collections):** Exact camelCase matching MongoDB collection name + `.model.ts` (e.g., `journal_entries` → `server/src/models/accounting/journalEntries.model.ts`, explicit `{ collection: 'journal_entries' }` option passed to Mongoose `Schema`). Total = `4+3+8+2+4+4+1+6+1+6+7 = 46`. (Pre-P012 Addendum adds `tax_rate_masters` in `billing/` and `financial_periods` in `accounting/`.)

### B.3 Fifteen Domain Ownership Boundaries & Import Rules

| # | Domain Boundary | Owns Collections / Logic | MVC Modules |
|---:|---|---|---|
| 1 | `platform` | `platform_firms`, `platform_admins`, platform health, opt-in firm summary | `routes/platform.*`, `controllers/platform.*`, `services/platform.*` |
| 2 | `identity-access` | `users`, `role_templates`, `project_assignments`, `login_sessions`, dual auth, `evaluatePermission()` | `auth.*`, `users.*`, `roleTemplates.*`, `middlewares/auth.ts`, `middlewares/rbac.ts` |
| 3 | `shared-directory` | `global_reference_masters`, `shared_clients`, `shared_cases`, `case_related_links`, `shared_change_requests`, `shared_merge_history`, `case_search_aliases` | `sharedClients.*`, `sharedCases.*`, `referenceMasters.*`, `changeRequests.*` |
| 4 | `firm-settings` | `firm_settings`, `sequence_counters`, approval/privacy flags, FY numbering | `firmSettings.*`, `utils/sequence.ts` |
| 5 | `client-counsel` | `client_profiles` (field-wise overrides), `counsel_profiles`, `counsel_fee_versions`, W.E.F. resolver | `clientProfiles.*`, `counsels.*`, `counselFeeResolver.service.ts` |
| 6 | `projects` | `projects`, `project_clients`, `project_counsels`, `project_related_links` (DAG cycle check) | `projects.*`, `relatedLinks.*` |
| 7 | `legal-operations` | `court_transactions`, `conferences`, `drafting_activities`, `internal_activities`, Cause List, Timeline | `hearings.*`, `conferences.*`, `drafting.*`, `internalActivities.*`, `causeList.*` |
| 8 | `documents` | `documents`, `document_versions`, `multer` upload guard, `StorageProvider` (Local / S3-R2-MinIO), signed downloads, `Playwright` HTML/CSS → PDF service (async worker) | `documents.*`, `services/storage.*`, `services/pdf.*` |
| 9 | `expenses` | `expenses`, single-payment settlement, approval gate | `expenses.*` |
| 10 | `billing` | `billable_activities`, `invoices`, `tax_rate_masters`, `credit_notes`, GST/RCM/half-up `roundOff` engine | `billableActivities.*`, `invoices.*`, `taxRates.*`, `creditNotes.*`, `services/invoiceCalc.service.ts` |
| 11 | `receivables` | `client_payments`, `client_payment_allocations`, TDS, multi-invoice allocation, `refund_reversals` (client) | `clientPayments.*`, `refunds.*` |
| 12 | `payables` | `counsel_payments`, installment payouts (capped ≤ accrued), TDS, Staff `PAYMENT_PAY` block, `refund_reversals` (counsel) | `counselPayments.*` |
| 13 | `accounting` | `chart_of_accounts`, `journal_entries` (incl. `counselFeeRecognition`), `financial_adjustments`, `financial_periods`, dynamic opening balance ledgers, Dual P&L | `accounting.*`, `financialPeriods.*`, `ledgers.*`, `pnl.*` |
| 14 | `reports` | `report_export_jobs`, 16/11/9 report query registry, role KPIs, `exceljs`/PDF async exports | `reports.*`, `dashboards.*`, `jobs/excelExport.job.ts`, `jobs/pdf.job.ts` |
| 15 | `notifications-audit` | `audit_events`, `notifications`, `approvals` orchestration, `idempotency_records`, reconciliation | `audit.*`, `notifications.*`, `approvals.*`, `jobs/reconciliation.job.ts` |

**Strict Architectural Import Rules (Enforced via ESLint + Code Review):**
1. `client/` **NEVER** imports from `server/` (zero Mongoose/BSON/DB leakage).
2. `controllers/` **NEVER** import Mongoose models directly or start MongoDB transactions — they delegate strictly to `services/`.
3. `services/` **NEVER** accept `firmId`, `createdBy`, or `approvedBy` from request payloads — every private DB call takes a verified `TenantContext` (`session.firmId`).
4. **Only `accounting.service.ts`** writes to `journal_entries` — `billing`, `receivables`, `payables`, and `expenses` invoke `accountingService.postJournal(session, payload)` inside the caller's MongoDB `ClientSession`.
5. No microservices extraction in v1 — keep single deployable modular monolith.

---

## Section C — REST `/api/v1`, Auth/Session, Async Worker, Storage & Observability Contracts (Sub-phase `006.3`)

### C.1 Standardized REST `/api/v1` Contract

- **Route Namespaces:**
  - `/api/v1/health/live` · `/api/v1/health/ready`
  - `/api/v1/platform/auth/*` & `/api/v1/platform/*` (Super Admin only; zero `firmId` claim)
  - `/api/v1/auth/*` (Firm login, refresh, logout, forgot/reset password)
  - `/api/v1/*` (Firm private & permitted shared endpoints; state transitions use explicit command verbs e.g. `POST /invoices/:id/finalize`, `POST /approvals/:id/decide`, `POST /client-payments`, `POST /refunds-reversals` — never arbitrary `PATCH status`)
- **Success Response Envelope:**
  ```json
  {
    "success": true,
    "data": {},
    "meta": { "page": 1, "limit": 25, "total": 142, "totalPages": 6 },
    "requestId": "req_01J..."
  }
  ```
- **Error Response Envelope:**
  ```json
  {
    "success": false,
    "error": {
      "code": "CONFLICT_STALE_VERSION",
      "message": "This record was modified by another user. Please reload and retry.",
      "details": [{ "field": "version", "issue": "expected 3" }],
      "retryable": false
    },
    "requestId": "req_01J..."
  }
  ```
- **18 Canonical Stable Error Codes:** `VALIDATION_ERROR` (`400`) · `UNAUTHORIZED` (`401`) · `ACCOUNT_INACTIVE` (`401`) · `FIRM_SUSPENDED` (`403`) · `FORBIDDEN` (`403`) · `ACTION_NOT_APPLICABLE` (`403`) · `PANEL_CEILING_DENIED` (`403`) · `SELF_APPROVAL_FORBIDDEN` (`403`) · `TENANT_ISOLATION_VIOLATION` (`403`/`404`) · `NOT_FOUND` (`404`) · `CONFLICT_STALE_VERSION` (`409`) · `IDEMPOTENCY_CONFLICT` (`409`) · `OVERPAYMENT_FORBIDDEN` (`400`/`409`) · `UNALLOCATED_REMAINDER_FORBIDDEN` (`400`) · `ACTIVITY_ALREADY_LOCKED` (`409`) · `FEE_VERSION_NOT_FOUND` (`400`/`404`) · `RATE_LIMITED` (`429`) · `INTERNAL_ERROR` (`500`).
- **Pagination, Filter & Sort Safety:** `page` default `1`, `limit` default `25` (**hard max `100`**); cursor support on high-volume timelines/audits; allow-listed `sortBy` + `filter` DTO per resource — zero raw MongoDB operators (`$where`, `$expr`, arbitrary regex DoS).
- **`Idempotency-Key` Header:** Mandatory on `invoiceFinalize`, `invoiceCancel`, `creditNotePost`, `clientPaymentPost`, `counselPaymentPost`, `refundReversalPost`, `expenseMarkPaid`, `financialAdjustmentPost`, `sharedRecordMerge`. Stored in `idempotency_records` with SHA-256 `requestHash`; matching replay returns saved outcome; mismatched payload returns `409 IDEMPOTENCY_CONFLICT`.
- **Health Endpoints:** `GET /api/v1/health/live` (process up, `200`) · `GET /api/v1/health/ready` (MongoDB ping + storage/queue readiness, minimal safe JSON — zero URIs/versions/secrets).
- **OpenAPI 3.1:** Generated from Zod schemas at `/api/v1/openapi.json` — enabled in `local`/`development`/`staging`; disabled or admin-protected in `production`.

### C.2 Authentication & Session Security Mechanism

- **Dual Isolated Issuers:** `platform` (`platform_admins`, audience `lex-platform`, `firmId: null`) vs. `firm` (`users`, audience `lex-firm`, mandatory `firmId`). A token issued by one issuer is unconditionally rejected by the other (`AUTH-004`).
- **Tokens & Rotating Refresh Cookie:**
  - Access JWT (`15m`, memory only — **never `localStorage`**): `{ sub, panel, firmId?, sessionId, authzVersion, iss, aud }`.
  - Refresh Token (`7d`): `HttpOnly`, `Secure` (prod/staging), `SameSite=Lax` (or `Strict` same-origin), hashed with SHA-256 inside `login_sessions`. Every refresh **rotates** the refresh token; presenting an already-rotated token triggers **reuse-detection revocation** of that session.
- **Immediate Status & Permission Revalidation:** Auth middleware verifies `authzVersion`, `user.status === 'active'`, and `platform_firms.status === 'active'` (backed by short TTL invalidation cache) so deactivation, suspension, or role edits take effect immediately.
- **CSRF, Headers, CORS & Rate Limiting:** Origin/CSRF double-submit check on cookie-authenticated refresh/logout; `helmet` strict CSP/HSTS/no-sniff; explicit `CORS_ORIGINS` allow-list; strict `express-rate-limit` on `/auth/login`, `/platform/auth/login`, forgot-password, exports, and uploads.

### C.3 Async Worker & Pluggable Queue Architecture

- **Interface (`JobQueueProvider`):** `enqueue(jobName, payload, opts)`, `registerHandler(jobName, handler)`, `getJobStatus(jobId)`.
- **Implementations:** `InProcessJobQueue` (zero-dependency local dev) · `BullMQJobQueue` (`BullMQ + Redis` for staging/production). Redis is **never** authoritative for money or access control.
- **Job Types:** `pdf.invoice`, `pdf.receipt`, `pdf.report`, `excel.reportExport`, `notification.dispatch`, `reconciliation.nightly`.
- **Mandatory Worker Security Envelope:** Every job carries `{ firmId, actorUserId, actorPanel, authzVersionSnapshot, requestId }`. Before querying/rendering data, the worker **re-verifies** active firm, active user, RBAC permission, `project_assignments`, and `fieldVisibility` flags.

### C.4 Private Object Storage Architecture

- **Interface (`StorageProvider`):** `putObject(key, stream, meta)`, `getSignedDownloadUrl(key, ttlSeconds)`, `deleteObject(key)`, `headObject(key)`.
- **Implementations:** `LocalPrivateStorageProvider` (private non-served folder outside `public/` for local dev) · `S3StorageProvider` (`@aws-sdk/client-s3` for **AWS S3 / Cloudflare R2 / MinIO** in staging/prod).
- **Key Namespace:** `firms/{firmId}/{ownerType}/{ownerId}/{documentId}/v{versionNo}-{uuid}.{ext}` (opaque random suffix; zero user-controlled path segments / zero path traversal).
- **Upload & Download Guard (`multer`):** `multer` enforces strict size ceiling (default `25 MB`), extension allow-list + magic-byte MIME verification (`PDF`, `JPG`, `JPEG`, `PNG`, `DOCX`), and SHA-256 checksum prior to storage write, plus malware scan hook (`quarantined -> active`), orphan object cleanup if MongoDB version tx aborts, and **backend authorization before every short-lived signed download URL** (`ttlSeconds = 120` default).
- **PDF Rendering:** Branded GST/RCM invoices, receipts, printable cause lists, dynamic ledgers, and reports render via **`Playwright` (HTML/CSS → PDF)** inside async worker jobs (`JobQueueProvider`), keeping API request threads non-blocking *(supersedes `pdfkit`)*. Excel exports use `exceljs`.

### C.5 Observability, Logging & Audit Architecture

- **Structured Logging (`pino` + `pino-http`):** JSON stdout logs carrying `requestId` (echoed via `X-Request-Id`), `panel`, redacted `firmId` hash/ID, route, status, and durationMs.
- **Mandatory Redaction List:** `*.password`, `*.passwordHash`, `*.refreshToken`, `*.authorization`, `*.cookie`, `*.bankAccountNumber`, `*.pan`, `*.gstin`, `*.internalSynopsis`, `*.clientSynopsis`, `*.secret`.
- **Logs vs. Business `audit_events`:** Technical logs expire via infra rotation; business `audit_events` store redacted old/new field changes with **zero IP address or device fingerprint** (`OOS-16`) and **no TTL deletion** on financial/permission audits (`H-10`).
- **Performance Telemetry:** Mongoose slow-query warning `> 200ms`. Non-binding engineering baseline targets (`H-13`): paginated list p95 `< 500ms`, search p95 `< 800ms`, routine tx p95 `< 1.5s`.

---

## Section D — Ten Architecture Decision Records (`ADR-001` – `ADR-010`) (Sub-phase `006.4`)

| ADR ID | Title | Status | Date | Context | Decision | Consequences & Trade-Offs | Linked Rules / Holds |
|---|---|---|---|---|---|---|---|
| `ADR-001` | Clean `client/` + `server/` MVC Modular Monolith over Monorepo & Microservices | `Accepted` | `2026-12-29` | Roadmap proposes `apps/*` + `packages/*` monorepo; initial scale is 3–4 firms (target 40+). | Use two clean folders (`client/` + `server/`) with MVC + `services/` + `jobs/` modular monolith. **Zero** `apps/`/`packages/` or microservices. | Simple onboarding, atomic transactions, clear debugging; types shared via disciplined contract parity + OpenAPI instead of workspace packages. | `RC-09` |
| `ADR-002` | Server-Derived Multi-Tenant Context (`firmId` Lock) & Tenant-Scoped Repository | `Accepted` | `2026-12-29` | Single logical database serves independent competing law firms; cross-firm leak is P0 catastrophic. | Resolve `firmId` strictly from verified JWT/session; enforce mandatory `firmId` parameter on `baseTenantRepository` for all private collections; reject client-supplied `firmId`. | Eliminates accidental unscoped queries and IDOR; requires disciplined repository usage enforced via code review & `TEN-001`/`002` tests. | `TEN-02`, `RC-08` |
| `ADR-003` | Global vs. Shared vs. Private Data Split & Privacy/Restriction Enforcement | `Accepted with Hold` | `2026-12-29` | Firms reuse basic identities/public cases while keeping strategy, overrides, fees, and money strictly private. | Separate `global_reference_masters` (SA-only), `shared_clients` (`sharingConsent`), `shared_cases` (`isRestricted` allowlist) from firm-private `client_profiles` (overrides) & `projects`. | Prevents duplication & cross-firm leaks; legal sufficiency of `sharingConsent=true` (`H-04`) and restricted grant authority (`H-05`) stay open holds. | `L-09`, `L-10`, `C22-01`, `C22-06`, `H-04`, `H-05` |
| `ADR-004` | Exact Monetary Precision (`Decimal128` + `decimal.js`, Half-Up `roundOff`) | `Accepted with Hold` | `2026-12-29` | JS binary float creates paisa rounding errors unacceptable in GST invoices, TDS, and double-entry ledgers. | Store all money/percentages/multipliers as BSON `Decimal128`; compute via `decimal.js` in `money.ts`; serialize as decimal strings in JSON; nearest-rupee half-up `roundOff`. | Exact accounting math with zero float drift; slight boilerplate parsing strings. Per-component GST rounding (`H-03`) & TDS rounding (`H-07`) await CA sign-off. | `C22-03`, `L-05`, `H-02`, `H-03`, `H-07` |
| `ADR-005` | MongoDB Atlas Short ACID Transactions, Optimistic Concurrency, Atomic Counters & Idempotency | `Accepted` | `2026-12-29` | Concurrent invoicing, receipt allocations, FY numbering, and payout installments can cause double locks or overpayments. | Use native replica-set multi-document ACID transactions across 24 core collections, `findOneAndUpdate` `$inc` FY counters, `version` optimistic locks, and `idempotency_records`. | Guarantees all-or-nothing financial integrity & retry safety; requires replica set locally (`P008`) & careful retry-on-write-conflict logic. | `L-04`, `L-06`, `TEN-04`, `AUDIT-03` |
| `ADR-006` | Dual-Issuer Auth, Per-Firm Isolated Accounts, Rotating HttpOnly Sessions & `authzVersion` | `Accepted` | `2026-12-29` | Same person may work for multiple firms; single-login firm switching introduces leak risk. | Separate `platform` vs `firm` issuers; unique `{firmId, normalizedEmail/Mobile}`; memory access JWT (`15m`) + rotating HttpOnly refresh cookie (`7d`); `authzVersion` check on every request. | Zero cross-firm session confusion & immediate revocation; user signs into each firm separately (by design). | `L-07`, `RC-08`, `AUTH-01`–`04`, `D-05` |
| `ADR-007` | Private Object Storage Abstraction & Append-Only Document Versioning | `Accepted with Hold` | `2026-12-29` | Storing PDFs/scans inside MongoDB bloats docs; public URLs leak privileged legal records. | Pluggable `StorageProvider` (`Local` dev / `S3-MinIO` prod), opaque keys under `firms/{firmId}/...`, SHA-256 checksums, append-only `document_versions`, short-lived signed downloads. | Small Mongo docs & zero public leaks; requires orphan-object cleanup and retention sign-off (`H-10`). | `DOC-01`–`04`, `H-10` |
| `ADR-008` | Versioned REST `/api/v1` Envelope, Stable Error Contract, Zod & OpenAPI 3.1 | `Accepted` | `2026-12-29` | Frontend, tests, and AI coding phases need one predictable, self-documenting API contract. | `/api/v1` with command verbs for state changes, unified `{success, data/error, requestId}` envelopes, 18 stable error codes, Zod DTO validation, and OpenAPI 3.1 generation. | Clean error UX, zero mass assignment, easy frontend mocking; modest schema maintenance discipline. | `BILL-*`, `PAY-*`, `AUDIT-03` |
| `ADR-009` | Pluggable Async Job Queue (`In-Process` / `BullMQ + Redis`), `Playwright` PDF Worker & `pino` Observability | `Accepted with Hold` | `2026-12-30` | Branded HTML/CSS PDF/Excel exports and reconciliation shouldn't block HTTP threads, yet local dev shouldn't require Redis to start. | `JobQueueProvider` with `InProcessJobQueue` (local) and `BullMQ + Redis` (staging/prod); render branded invoices/receipts/cause lists/ledgers/reports via **`Playwright` (HTML/CSS → PDF)** inside async workers (**supersedes `pdfkit`**); worker re-verifies authz; `pino` redacted logs + `>200ms` slow-query alerts. | Pixel-accurate PDFs & non-blocking APIs with zero-friction local queue setup; `InProcess` loses jobs on crash (dev only); Playwright browser binary required in worker container. SLO targets (`H-13`) pending pilot sign-off. | `RPT-03`, `RPT-04`, `H-13` |
| `ADR-010` | Deployment Topology, 4 Environments, India-Region Hosting & Backup/PITR Baseline | `Accepted with Hold` | `2026-12-29` | Legal data requires India residency, strict env separation, and tested disaster recovery. | 4 isolated envs (`local`, `development`, `staging`, `production`); single app + MongoDB Atlas replica set in India (`ap-south-1`); TLS, secrets manager, daily backups (30–90d) + PITR. | Predictable ops & low initial cost; concrete RPO/RTO values (`H-11`) & retention schedules (`H-10`) await client/infra sign-off before prod. | `SRS 9.4`, `H-10`, `H-11` |

---

## Section E — Environment Configuration Matrix (`local` · `development` · `staging` · `production`)

Validated via **Zod** at boot (`server/src/config/env.ts` & `client/src/config/env.ts`); app refuses to start on missing/invalid required variables. **Zero secrets ever committed to Git.**

### `server/.env.example` Contract (1-to-1 Parity with `server/src/config/env.ts`)

| Variable | Type | Required / Default | `local` / `development` | `staging` / `production` | Notes / Secret Handling |
|---|---|---|---|---|---|
| `NODE_ENV` | enum | Default `development` | `development` | `staging` / `production` | Controls hardening gates, cookie `Secure`, OpenAPI exposure |
| `PORT` | int `1..65535` | Default `5000` | `5000` | platform-assigned | HTTP listen port |
| `APP_TIMEZONE` | IANA string | Default `Asia/Kolkata` | `Asia/Kolkata` | `Asia/Kolkata` | Validated via `Intl.DateTimeFormat`; FY reporting timezone |
| `API_PREFIX` | string (`/…`) | Default `/api/v1` | `/api/v1` | `/api/v1` | REST API base mount prefix |
| `MONGODB_URI` | URI string | **Yes** | Atlas dev / local RS URI | Atlas `ap-south-1` RS URI | **Secret** — must match `mongodb://` or `mongodb+srv://`; no placeholders in staging/prod |
| `MONGODB_DB_NAME` | string | Optional | `law_firm_erp_dev` | `law_firm_erp_staging` / `prod` | Explicit logical DB metadata (optional when encoded in URI) |
| `CORS_ORIGIN` | origin / CSV | **Yes** | `http://localhost:5173` | exact HTTPS origins | Wildcard `*` and `localhost`/`127.0.0.1` forbidden in staging/prod |
| `TRUST_PROXY` | strict bool | Default `false` | `false` | `true` behind reverse proxy | Strict `"true"\|"false"\|"1"\|"0"` parser (rejects arbitrary strings) |
| `RATE_LIMIT_WINDOW_MS` | positive int | Default `900000` | `900000` | `900000` | Express rate-limit window (ms) |
| `RATE_LIMIT_MAX` | positive int | Default `100` | `100` | tuned ceiling | General API request ceiling per window |
| `AUTH_RATE_LIMIT_MAX` | positive int | Default `10` | `10` | tuned ceiling | Strict login/reset ceiling per window |
| `JWT_FIRM_ACCESS_SECRET` | string `≥32` | **Yes** | dev random (`64`-hex) | secret manager | **Secret** — distinct from all other 3 JWT secrets (`ADR-006`) |
| `JWT_FIRM_REFRESH_SECRET` | string `≥32` | **Yes** | dev random (`64`-hex) | secret manager | **Secret** — distinct firm refresh signing key |
| `JWT_PLATFORM_ACCESS_SECRET` | string `≥32` | **Yes** | dev random (`64`-hex) | secret manager | **Secret** — distinct platform access signing key |
| `JWT_PLATFORM_REFRESH_SECRET` | string `≥32` | **Yes** | dev random (`64`-hex) | secret manager | **Secret** — distinct platform refresh signing key |
| `FIELD_ENCRYPTION_KEY` | string `≥32` | Optional dev / **Yes** staging+prod | dev `64`-hex (`32B`) | secret manager / KMS | **Secret** — PAN/GSTIN/bank encryption; no placeholders in staging/prod |
| `JWT_ACCESS_TTL` | duration | Default `15m` | `15m` | `15m` | Matches `/^\d+[smhd]$/` |
| `JWT_REFRESH_TTL` | duration | Default `7d` | `7d` | `7d` | Matches `/^\d+[smhd]$/` |
| `COOKIE_SECURE` | strict bool | Default `false` | `false` | **`true`** | Required `true` in staging/prod and whenever `COOKIE_SAMESITE=none` |
| `COOKIE_SAMESITE` | enum | Default `lax` | `lax` | `strict` / `lax` / `none` | `strict \| lax \| none` |
| `COOKIE_DOMAIN` | string | Optional | empty | exact domain | Empty string normalized to `undefined` |
| `STORAGE_PROVIDER` | enum | Default `local` | `local` | **`s3`** (`local` forbidden in prod) | Pluggable `StorageProvider` (`local \| s3`) |
| `LOCAL_STORAGE_DIR` | path | Default `./storage` | `./storage` | n/a | Gitignored private local directory (never served statically) |
| `S3_ENDPOINT` | HTTP(S) URL | Optional (req. R2/MinIO) | `http://127.0.0.1:9000` (MinIO) | R2 endpoint / empty AWS S3 | Valid `http://` or `https://` URL when set |
| `S3_REGION` | string | Default `ap-south-1` | `ap-south-1` | `ap-south-1` / `auto` (R2) | Bucket region |
| `S3_BUCKET` | string | If `STORAGE_PROVIDER=s3` | `law-firm-erp-dev` | private prod bucket | Zero public bucket access (`ADR-007`) |
| `S3_ACCESS_KEY_ID` | string | If `STORAGE_PROVIDER=s3` | dev MinIO key | IAM / secret manager | **Secret** — no placeholders in staging/prod |
| `S3_SECRET_ACCESS_KEY` | string | If `STORAGE_PROVIDER=s3` | dev MinIO key | IAM / secret manager | **Secret** — redacted from logs/summaries |
| `S3_FORCE_PATH_STYLE` | strict bool | Default `false` | `true` (MinIO) | `false` (AWS S3 / R2) | Path-style addressing toggle |
| `MAX_UPLOAD_MB` | int `1..100` | Default `25` | `25` | `25` | File upload ceiling (`multer`) |
| `SIGNED_URL_TTL_SECONDS` | int `30..900` | Default `120` | `120` | `120` | Short-lived authorized download window |
| `QUEUE_PROVIDER` | enum | Default `inprocess` | `inprocess` | **`redis`** (`inprocess` forbidden in prod) | Pluggable `JobQueueProvider` (`inprocess \| redis`) |
| `REDIS_URL` | URI string | If `QUEUE_PROVIDER=redis` | `redis://127.0.0.1:6379` | managed `rediss://` TLS URI | **Secret** — must start with `redis://` or `rediss://` |
| `LOG_LEVEL` | enum | Default `info` | `info` / `debug` | `info` | `fatal \| error \| warn \| info \| debug \| trace \| silent` |
| `SLOW_QUERY_THRESHOLD_MS` | positive int | Default `200` | `200` | `200` | Mongoose slow-query warning threshold (ms) |
| `ENABLE_OPENAPI_DOCS` | strict bool | Default `false` | `true` | `staging:true`, **`prod:false`** | Must be `false` in `production` |

### `client/.env.example` Contract (1-to-1 Parity with `client/src/config/env.ts`)

| Variable | Type | Required / Default | Notes |
|---|---|---|---|
| `VITE_API_BASE_URL` | HTTP(S) URL | Default `http://localhost:5000/api/v1` (**Yes** in staging/prod) | Must NOT point to `localhost`/`127.0.0.1` in `staging` or `production` |
| `VITE_APP_NAME` | string | Default `Multi-Firm Law Firm Management System` | Display application title |
| `VITE_APP_ENV` | enum | Default `local` | `local \| development \| staging \| production` |
| `VITE_SHOW_PROTOTYPE_BANNER` | strict bool | Default `true` (**`false`** in prod) | `true` for `DEMO 0` / `DEMO 1`; **must** be `false` in `production` |

*(Reminder: `VITE_*` variables are bundled into browser JS — `client/src/config/env.ts` rejects any secret-like `VITE_*` key name matching `SECRET`, `PASSWORD`, `PRIVATE_KEY`, `MONGODB_URI`, `REDIS_URL`, `ACCESS_KEY`, or `TOKEN_HASH`.)*

---

## Section F — Phase 006 Acceptance Gate & Sign-Off Block

> Phase `P006` exit gate (Roadmap p.14): *"Architecture diagram and ADRs reviewed; all major technology choices recorded."*

| # | Approver Role | Sign-Off Scope | Status | Date |
|---:|---|---|---|---|
| 1 | **Principal Architect** | Stack lock, `client/` + `server/` MVC modular monolith (`RC-09`), 15 domain boundaries, import rules, all 10 ADRs (`ADR-001`–`ADR-010`) | `Prepared — Ready for Review` | `2026-12-29` |
| 2 | **Security / Technical Lead** | Dual-issuer auth, rotating HttpOnly cookies, `authzVersion`, private storage, worker authz re-check, log redaction, `.env` contracts | `Pending Review` | `2026-12-29` |
| 3 | **Development Lead** | 46-model domain grouping, `Playwright` PDF/`exceljs`/`decimal.js`/`bcryptjs`/`multer`/`pino`, REST `/api/v1` envelopes, 18 error codes, readiness for `P008`/`P012` | `Pending Review` | `2026-12-30` |

---

## Section G — Pre-P012 Schema, Index & Guardrail Lock Addendum (`2026-12-30`)

These 8 architecture decisions take precedence over earlier ERD `v1.0` drafts prior to `P012` Mongoose model authoring. See [02-requirement-traceability-matrix.md](file:///c:/Users/inoce/Desktop/new%20project/docs/02-requirement-traceability-matrix.md) for per-field and index details.

1. **Per-Counsel Fee Lines & `billable_activities` `sourceLineId` Strategy (`ADR-011`):**
   - `court_transactions` and `conferences` embed bounded `counselFeeLines[]` subdocuments containing: `sourceLineId` (`ObjectId` `_id`), `counselProfileId`, `feeHead` (`appearance | longArgument | conference | other`), `activityDate` (date-only), `feeVersionId`, `originalFee` (`Decimal128`), `overrideReason`, `counselPayableAmount` (`Decimal128`), `clientBillableAmount` (`Decimal128`), and `approvalStatus`.
   - `billable_activities` uses a **single unique index** `{ firmId: 1, sourceType: 1, sourceId: 1, sourceLineId: 1 }` (removing the duplicate ERD p.37 typo). **Single-line strategy:** for single-line sources (`drafting`, `expense`, `otherApprovedActivity`), `sourceLineId` is set deterministically equal to `sourceId` (never `null`), ensuring uniform uniqueness without nullable compound-key edge cases. Multiple counsels on the same hearing/conference each create an independent row with zero daily appearance cap.
2. **46-Collection Baseline (+`tax_rate_masters`, +`financial_periods`):**
   - `#45 tax_rate_masters` (`billing/`, `PRIVATE firmId`, Phase `P058`): versioned GST/SAC config (`sacCode`, `taxCategory`, `gstRate: Decimal128`, `isExemptDefault`, `isRcmDefault`, `effectiveFrom`, `effectiveTo`, `version`, `status`, `approvedBy`, `approvedAt`). Tax updates NEVER recalculate finalized invoices. `invoices` snapshots `placeOfSupplyStateCode`.
   - `#46 financial_periods` (`accounting/`, `PRIVATE firmId`, Phase `P079`): `financialYear`, `status` (`open | closed`), `closeThroughDate` (date-only), `closedBy`, `closedAt`, `reopenApproval`. Blocks backdated postings `<= closeThroughDate` except authorized closed-period adjustment journals.
3. **Unified `login_sessions` & Scoped `sequence_counters`:**
   - `login_sessions`: `actorType: 'platformAdmin' | 'firmUser'`, `actorId: ObjectId`, `firmId: ObjectId | null` (strictly `null` for `platformAdmin`; required non-null for `firmUser`), `refreshTokenHash`, `createdAt`, `expiresAt`, `revokedAt`, `revocationReason`.
   - `sequence_counters`: `scopeType: 'platform' | 'firm'`, `firmId: ObjectId | null` (`platform` + `null` for global `sharedClient` `SC-0001` & `sharedCase` codes; `firm` + required `firmId` for firm sequences). Unique index: `{ scopeType: 1, firmId: 1, numberType: 1, financialYear: 1 }`.
4. **Hard Unique MongoDB Indexes:**
   - `project_clients`: partial unique `{ firmId: 1, projectId: 1 }` with `partialFilterExpression: { isPrimary: true }`.
   - `global_reference_masters`: unique `{ masterType: 1, parentId: 1, normalizedName: 1 }`.
5. **Accounting, Accrual Idempotency, Payout Cap & Cash P&L Filter:**
   - `journal_entries.sourceType` enum explicitly adds **`counselFeeRecognition`**: `invoice | clientPayment | counselFeeRecognition | counselPayment | expense | creditNote | refund | adjustment | openingMigration`.
   - 1-to-1 idempotent accrual: `counselFeeRecognition` sets `sourceId = billable_activities._id` under partial unique `{ firmId: 1, sourceType: 1, sourceId: 1 }` (original non-reversal postings).
   - Counsel payout cap: cumulative posted `counsel_payments` gross payouts per `(firmId, counselProfileId, projectId)` MUST never exceed total accrued counsel payable; refunds/reversals link back to the original posting.
   - Cash P&L expense eligibility filter: when `firm_settings.approvalFlags.expense === true`, eligible iff `paymentStatus === 'paid' && approvalStatus === 'approved'`; when `false`, eligible iff `paymentStatus === 'paid' && approvalStatus === 'notRequired'`.
6. **Field-Level Schema Completions:** Synced across `docs/02` and `docs/03` (`projects.representingPartyRole`, `conferences` time/duration/mode, `drafting_activities` `documentType`/`documentDetails`, `internal_activities` nullable `projectId` mandatory iff expense linked + `startTime`/`endTime`, `counsel_profiles.counselType` incl. `junior`, `client_profiles.contactOverrides`, and `project_related_links` 12 locked types + optional `toProjectId`/`toSharedCaseId` ≥1 required).
7. **Shared Directory Security Contracts (`P025`, `P027`):**
   - `sharingConsent` `true -> false` immediately hides the client from cross-firm search/autocomplete/duplicate hints/global exports while previously linked firms retain uninterrupted access to existing `client_profiles` snapshots, projects, invoices, and history (no cascading break/delete).
   - Every `case_search_aliases` query (search, autocomplete, counts, pagination, ranking, exports) MUST apply `{ $or: [{ isRestricted: false }, { creatorFirmId: firmId }, { authorizedFirmIds: firmId }] }` as the **very first `$match` / filter stage** (denormalized fields synced atomically with `shared_cases`).
8. **Strict Date-Only vs. Timestamp Contract (`Asia/Kolkata`):** Date-only fields (`hearingDate`, `nextHearingDate`, `conferenceDate`, `activityDate`, `expenseDate`, `assignedDate`, `completionDate`, `filedDate`, `invoiceDate`, `postingDate`, `effectiveFrom`, `effectiveTo`, `closeThroughDate`) use zero-timezone-shift representation (`YYYY-MM-DD` string or normalized UTC midnight with strict date-only parsing/serialization — never shift day on `+05:30` conversion). Time-of-day (`startTime`, `endTime`) uses `"HH:mm"`. System/audit timestamps (`createdAt`, `updatedAt`, `approvedAt`, `postedAt`, `revokedAt`) use UTC BSON `Date` / ISO-8601. Financial year reporting is strictly April–March in `Asia/Kolkata`.
