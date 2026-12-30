# AGENTS.md — Mandatory Agent & Engineering Rulebook

> Multi-Firm Law Firm Management System & Legal Accounting ERP (`client/` + `server/` Clean MVC MERN).
> Keep this file concise and authoritative. Never bypass any rule below.

## 1. Mandatory Pre-Phase Read Rule
Before coding or editing **any** phase or sub-phase:
1. Read that phase's row and `Notes` column in `docs/phase-tracker.md`.
2. Read the relevant sections of:
   - `docs/01-project-baseline.md`
   - `docs/02-requirement-traceability-matrix.md`
   - `docs/06-solution-architecture-and-adrs.md`
3. Check `docs/03-business-processes-and-state-machines.md`, `docs/04-personas-access-matrix-and-journeys.md`, and `docs/05-information-architecture-and-ui-spec.md` whenever touching workflows, RBAC, or UI.
4. Execute **strictly one phase/sub-phase at a time** with zero unapproved scope creep.

## 2. Source Precedence Rule
`docs/01`–`06` Markdown specs + this `AGENTS.md` **govern over the 4 static PDFs** inside `docs/` whenever an addendum, reconciliation, or Project Owner lock exists:
- **Never modify, rename, move, or delete** the 4 source PDFs in `docs/`.
- **`RC-08`:** Separate per-firm login (`Firm Code + Email/Mobile + Password`); top bar displays a **static Firm Name / Firm Code Badge** — **no** multi-firm switcher dropdown.
- **`RC-09`:** Clean `client/` + `server/` MVC structure (with `services/` & `jobs/` inside `server/src/`) — **no** `apps/` or `packages/` monorepo bloat.
- **46-collection baseline:** ERD `v1.0` (44) + `#45 tax_rate_masters` + `#46 financial_periods` (Pre-P012 Addendum, `2026-12-30`).
- **Workspace path safety:** Always use the literal space in `c:\Users\inoce\Desktop\new project\` — never create a `%20` directory.

## 3. Eight Locked Pre-P012 Architecture & Schema Guardrails
1. **Per-Counsel Fee Lines & `billable_activities` Uniqueness:** Embed bounded `counselFeeLines[]` on `court_transactions` and `conferences` (stable `sourceLineId`, `counselProfileId`, `feeHead`, `activityDate`, `feeVersionId`, `originalFee`, `overrideReason`, `counselPayableAmount`, `clientBillableAmount`, `approvalStatus`). `billable_activities` has ONE unique index: `{ firmId, sourceType, sourceId, sourceLineId }` (`sourceLineId = sourceId` for single-line sources like `drafting`/`expense`). No daily appearance cap.
2. **46 Collections (`+tax_rate_masters`, `+financial_periods`):** `#45 tax_rate_masters` (`PRIVATE firmId`, versioned GST/SAC, `gstRate` `Decimal128`, updates never recalculate finalized invoices; `invoices.placeOfSupplyStateCode` snapshot). `#46 financial_periods` (`PRIVATE firmId`, `open | closed`, date-only `closeThroughDate`, `reopenApproval`, blocks backdated postings `<= closeThroughDate` except authorized adjustment journals).
3. **Platform vs. Firm Scope (`login_sessions` & `sequence_counters`):** `login_sessions` is unified (`actorType: 'platformAdmin' | 'firmUser'`, `actorId`, `firmId: ObjectId | null` strictly `null` for `platformAdmin`, required for `firmUser`). `sequence_counters` carries `scopeType: 'platform' | 'firm'`, `firmId: ObjectId | null`, unique `{ scopeType, firmId, numberType, financialYear }`.
4. **Hard Unique MongoDB Indexes:** `project_clients` partial unique `{ firmId, projectId }` with `partialFilterExpression: { isPrimary: true }`; `global_reference_masters` unique `{ masterType, parentId, normalizedName }`.
5. **Accounting & Cash P&L Integrity:** `journal_entries.sourceType` includes `counselFeeRecognition` (1-to-1 idempotent accrual with `sourceId = billable_activities._id` under partial unique `{ firmId, sourceType, sourceId }`). Cumulative posted `counsel_payments` gross per `(firmId, counselProfileId, projectId)` must never exceed accrued counsel payable. Cash P&L expense filter: `approvalFlags.expense === true` -> `paymentStatus === 'paid' && approvalStatus === 'approved'`; `false` -> `paymentStatus === 'paid' && approvalStatus === 'notRequired'`.
6. **Field-Level Completions:** `projects.representingPartyRole` (`... | other`); `conferences` `startTime`/`endTime`/`durationMinutes`/`mode` (`chamber|court|online|phone|other`); `drafting_activities` `documentType` + `documentDetails`; `internal_activities` nullable `projectId` (mandatory iff expense attached) + `startTime`/`endTime`; `counsel_profiles.counselType` includes `junior` (distinct from `engagementRole`); `client_profiles.contactOverrides`; `project_related_links` 12 locked types (`appealOf|arisingOutOf|crossAppeal|transferPetition|connected|relatedProceedings|clubbed|tagged|crossFir|bail|execution|transferredFrom`) with optional `toProjectId`/`toSharedCaseId` (at least one required).
7. **Shared Directory Security Contracts:** Switching `shared_clients.sharingConsent` `true -> false` immediately hides from cross-firm search/autocomplete/duplicates/global exports while previously linked firms retain uninterrupted access to existing `client_profiles` snapshots, projects, invoices, and history. Every `case_search_aliases` query MUST apply `{ $or: [{ isRestricted: false }, { creatorFirmId: firmId }, { authorizedFirmIds: firmId }] }` as its **very first `$match` / filter stage**.
8. **Strict Date-Only vs. Timestamp Contract (`Asia/Kolkata`):** Date-only fields (`hearingDate`, `nextHearingDate`, `conferenceDate`, `activityDate`, `expenseDate`, `assignedDate`, `completionDate`, `filedDate`, `invoiceDate`, `postingDate`, `effectiveFrom`, `effectiveTo`, `closeThroughDate`) use zero-timezone-shift storage/serialization (never shift day on `+05:30`). Time-of-day (`startTime`, `endTime`) uses `"HH:mm"`. System/audit timestamps use UTC BSON `Date` / ISO-8601. FY is strictly April–March (`Asia/Kolkata`).

## 4. Non-Negotiable Core & Decision-Hold Gating Rules
- **Money & Tenancy:** Use `Decimal128` + `decimal.js` only (never JS `Number` for money/tax/shares). Derive `firmId` strictly from verified server session; never trust client-supplied `firmId`. No IP/device tracking in audit logs (`OOS-16`).
- **Decision Holds:** Never guess or hard-code unresolved policy decisions (`D-01`–`D-09`, `H-01`–`H-14` — especially `D-01` indivisible activity allocation, `D-02` GST/RCM CA sign-off, `D-03`/`H-04` sharing-consent evidence, `H-05` restricted access grants). Implement only the documented safe baseline and keep gated behind sign-off.
- **Out-of-Scope Guardrails (`OOS-01`–`OOS-19`):** No client portal, task module, calendar/sync, eCourts API, payment gateway, email/SMS/WhatsApp reminders, Hindi UI, cheque bounce, manual opening balance, multi-bank, general overhead, client rate card, unallocated advances, ageing reports, counsel bank/PAN/enrollment, or extra fee heads.

## 5. Mandatory Automated Test Rule
Every schema invariant, unique/partial index, tenant isolation boundary, `case_search_aliases` first-stage filter, `sharingConsent` opt-out preservation check, date-only no-shift rule, `counselFeeRecognition` 1-to-1 idempotency, payout cap, Cash P&L expense gate, and RBAC rule MUST ship with automated unit/integration/security tests in its implementing phase so CI blocks regressions.

## 6. Locked Technology Stack Summary (`docs/06` Sec. A)
- **Frontend (`client/`):** React 19 + TS (strict) + Vite + Tailwind CSS + `shadcn/ui` (Radix UI) + Lucide React (strictly mapped to the 8 `tokens.css` hex tokens; zero MUI) · React Router + TanStack Query + TanStack Table · React Hook Form + Zod · Zustand (optional, UI-only — never `firmId`/RBAC) · `date-fns` (`Asia/Kolkata` date-only safe) · Recharts (optional, `P083+`, Navy `#172536` / Gold `#B5975A`) · Vitest + RTL + Playwright (E2E) + ESLint + Prettier.
- **Backend (`server/`):** Node.js 26 + Express 5 + TS (strict) + `tsx` · MongoDB Atlas (`ap-south-1` replica set) + Mongoose · **`decimal.js` + `Decimal128`** · Zod (+ OpenAPI 3.1) · **`bcryptjs`** + `jsonwebtoken` (dual-issuer, rotating HttpOnly cookie) + `helmet`/`cors`/`cookie-parser`/`express-rate-limit` · **`pino` + `pino-http`** (redacted; zero IP/device in `audit_events`) · **`multer`** + `StorageProvider` (`Local` / `@aws-sdk/client-s3` for AWS S3, Cloudflare R2, MinIO) · **`Playwright` HTML/CSS→PDF** (in async worker) + `exceljs` · `JobQueueProvider` (`InProcessJobQueue` / `BullMQ + Redis`) · Vitest + Supertest + ESLint + Prettier.
