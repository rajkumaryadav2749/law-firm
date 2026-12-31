# AI Workflow Rules, Prompt Protocol & Memory-Lock Note
Project: Multi-Firm Law Firm Management System & Legal Accounting ERP (Clean MVC MERN)
Last Updated: 30 Dec 2026
Purpose: Single continuity & anti-hallucination reference note for Gemini (prompt architect/auditor) and Antigravity (coding agent). Mirrors the active NotebookLM source note. Do NOT replace `AGENTS.md` or touch the 4 original PDFs.

---

## 1. Mandatory Working Loop (Prompting & Verification)

1. **Rule No. 1 — Mandatory Milestone-Closing Sync & New-Chat Handshake Protocol:**
   - **Trigger Gates:** After completing **each** milestone closing phase — `M2/P020`, `M3/P029`, `M4/P038`, `M5/P053`, `M6/P063`, `M7/P069`, `M8/P082`, `M9/P089`, `M10/P100` (before starting the next milestone).
   - **Deliverable A (Docs-Only Sync Prompt):** Issue and execute a standalone Antigravity docs-only sync prompt that regenerates/updates strictly the 3 living continuity files from real disk state: `docs/CODEBASE_MAP.md`, `docs/AI_Workflow_Rules_And_Memory_Lock_Note.md`, and an audit of `docs/phase-tracker.md` (zero code edits, zero installs, zero commits, untouched source PDFs/`AGENTS.md`/`docs/01`–`06`).
   - **Deliverable B (Ready-to-Paste 5-Line Handshake):** End the sync with a compact 5-line handshake block pre-filled with latest Git commit SHA, active milestone/phase checkpoint, exact built files on disk, pending env/DB status, and next sub-phase to paste when opening a clean new chat.
   - **NotebookLM Source Hygiene Rule:** Static baseline sources (`AGENTS.md`, `docs/01`–`06`, and the 4 original v1.0 PDFs) are uploaded **once**. At each milestone sync gate, replace **only** the 3 living files (`docs/CODEBASE_MAP.md`, `docs/AI_Workflow_Rules_And_Memory_Lock_Note.md`, `docs/phase-tracker.md`) using **Remove-old → Upload-new** so stale checkpoints never contaminate retrieval.

2. **Read Sources First (No Memory-Only Prompting):**
   - Before starting any phase or issuing a prompt, read the relevant sections from `AGENTS.md`, `docs/01`–`06`, `docs/CODEBASE_MAP.md`, `docs/phase-tracker.md`, and the 4 untouched original v1.0 PDFs (SRS, ERD, Roadmap, System_UI_Color_Palette).
   - Never assume file paths, field names, enum values, or prior code exist — inspect current repo files before editing.

3. **Phase Triage Analysis Before Each Phase:**
   - Check importance/risk, exact sub-phase count, dependencies, and `docs/phase-tracker.md` Notes guardrail tags.
   - Prompt split policy:
     - **Critical (4 prompts — 1 sub-phase per prompt):** Security, auth/sessions, multi-tenancy, restricted privacy, W.E.F. fee versioning/snapshots, GST/RCM/roundOff, invoice locks, receipts/TDS/allocations/reversals, counsel payouts, journals, `financial_periods`, Dual P&L, migration (`P013`–`P018`, `P025`, `P027`–`P028`, `P032`–`P033`, `P054`–`P062`, `P064`–`P068`, `P070`–`P082`, `P090`, `P094`–`P095`).
     - **High / Tooling-heavy (3 prompts):** Foundation/setup phases (`P009`, `P010`, `P012`, `P034`–`P036`, `P087`).
     - **Standard CRUD / Feature (2 prompts):** Backend + tests, then Frontend UI + wiring + regression.
     - **Light Docs / Review (1 prompt):** Small checklists or tightly coupled reviews.

4. **Prompt Formatting Rules:**
   - Single copyable Markdown code block with zero nested triple backticks inside.
   - Always include exact Phase/Sub-phase ID, pre-read list, In-Scope vs Out-of-Scope boundaries, exact file paths, technical/security rules, automated tests (never defer), verification commands, honest-evidence reporting, and `docs/phase-tracker.md` update rules.

5. **Verification Loop & 3-Layer Memory Lock (No Blind Trust in Any AI):**
   - Never accept external AI (e.g., ChatGPT) PDF gap claims blindly — run a read-only verbatim quote extraction directly from the original PDF before changing any spec or schema.
   - Rules are enforced through 3 layers instead of chat memory:
     1. Repo root `AGENTS.md` (auto-read rulebook, <= 120 lines)
     2. `docs/phase-tracker.md` Notes column (per-phase exact guardrail tags)
     3. Automated unit, schema/index, RBAC, 2-firm tenant isolation, financial calculation, and E2E tests in CI.

6. **Decision Holds:**
   - Do not invent or silently override items under Decision Hold (`H-01`–`H-14`, `D-01`–`D-09`).

---

## 2. Source Precedence Hierarchy (Highest to Lowest)

1. `AGENTS.md` + `docs/01`–`06` reconciled Markdown specs (including Pre-P012 Schema & Guardrail Addendum and `docs/06` v1.2 Tech Stack Lock)
2. Latest Client Clarifications (`C22-01`–`C22-06`) & explicit Project Owner locks (`RC-08`, `RC-09`, Option 1 optional Docker)
3. 12 Locked Database Rules (`L-01`–`L-12`), Resolved Contradictions (`RC-01`–`RC-09`), and `C16-01`–`C16-16`
4. `Multi_Firm_Law_Firm_Complete_Project_SRS_Master_Handover_v1.0.pdf` & `Multi_Firm_Law_Firm_MongoDB_Database_Design_ERD_v1.0.pdf`
5. `System_UI_Color_Palette.pdf` (visual styling only — never overrides functional or security rules)
6. Original Single-Firm Intake Brief (SRS Appendix D — historical reference only)

---

## 3. ChatGPT Audit + Verbatim PDF Verification — 8 Locked Pre-P012 Upgrades

Verified via read-only verbatim extraction on ERD PDF sections 5.2, 5.6, 5.8, 5.22, 5.33, 5.40, 5.43 + keyword searches. All 8 upgrades are locked in `AGENTS.md`, `docs/02`, `docs/03`, `docs/06`, and `docs/phase-tracker.md`:

1. **Per-Counsel Fee Lines (`court_transactions`, `conferences` -> `billable_activities`):** Bounded `counselFeeLines[]` with stable `sourceLineId`, `counselProfileId`, `feeHead`, `activityDate` (date-only), `feeVersionId`, `originalFee` (`Decimal128`), `overrideReason`, `counselPayableAmount` (`Decimal128`), `clientBillableAmount` (`Decimal128`), `approvalStatus`. Single unique index on `billable_activities`: `{ firmId: 1, sourceType: 1, sourceId: 1, sourceLineId: 1 }`. No daily appearance cap.
2. **44 -> 46 Logical Collections (+`#45 tax_rate_masters`, +`#46 financial_periods`):**
   - `tax_rate_masters` (PRIVATE `firmId`, `P058`): versioned GST/SAC rates; updates never recalculate finalized invoices; add `invoices.placeOfSupplyStateCode` snapshot.
   - `financial_periods` (PRIVATE `firmId`, `P079`): `open | closed`, `closeThroughDate`, reopen approval; blocks backdated postings except authorized closed-period adjustments.
   - Updated counts: `Decimal128` collections = `16`, ACID collections = `26`, models tree = `4+3+8+2+4+4+1+6+1+6+7 = 46`.
3. **Unified `login_sessions` & Scoped `sequence_counters`:**
   - `login_sessions`: `actorType: 'platformAdmin' | 'firmUser'`, `actorId`, `firmId: ObjectId | null` (`null` for `platformAdmin`, required for `firmUser`).
   - `sequence_counters`: `scopeType: 'platform' | 'firm'`, `firmId: ObjectId | null` (`null` for global `SC-0001` / Shared Case codes); unique `{ scopeType: 1, firmId: 1, numberType: 1, financialYear: 1 }`.
4. **Hard MongoDB Unique Constraints:**
   - `project_clients`: partial unique index `{ firmId: 1, projectId: 1 }` where `{ isPrimary: true }`.
   - `global_reference_masters`: `unique: true` on `{ masterType: 1, parentId: 1, normalizedName: 1 }`.
5. **Accounting & P&L Integrity Rules:**
   - `journal_entries.sourceType` includes `counselFeeRecognition` (1-to-1 idempotent accrual linking `sourceId` to `billable_activities._id`).
   - Counsel payout cap: cumulative posted `counsel_payments` gross <= accrued counsel payable.
   - Cash P&L expense filter: approval ON -> `paymentStatus === 'paid' && approvalStatus === 'approved'`; approval OFF -> `paymentStatus === 'paid' && approvalStatus === 'notRequired'`.
6. **Field-Level Schema Completions:** `projects.representingPartyRole`; `conferences` (`startTime`, `endTime`, `durationMinutes`, exact `mode` enum); `drafting_activities` (`documentType`, `documentDetails`); `internal_activities` (nullable `projectId`, mandatory only if expense attached, + `startTime`/`endTime`); `counsel_profiles.counselType` includes `junior` (distinct from `project_counsels.engagementRole`); `client_profiles.contactOverrides`; `project_related_links` (12 canonical types + optional `toProjectId`/`toSharedCaseId`).
7. **Shared Directory Security Contracts:**
   - `sharingConsent` opt-out (`true -> false`): immediately hides from cross-firm search/autocomplete/exports while preserving existing linked firms' `client_profiles` snapshots and historical records.
   - `case_search_aliases`: mandatory FIRST `$match` filter `{ $or: [{ isRestricted: false }, { creatorFirmId: firmId }, { authorizedFirmIds: firmId }] }` before projection, sort, limit, or count.
8. **Strict Date-Only vs Timestamp Contract (`Asia/Kolkata`):**
   - Date-only business fields use zero-timezone-shift `YYYY-MM-DD` (or normalized UTC midnight); time-of-day uses `HH:mm`; system/audit timestamps use UTC BSON `Date`; FY is April–March in `Asia/Kolkata`.

### Naming Points to Re-Verify Before Coding Affected Phases
- Confirm `firm_settings` approval flag key naming (`approvalFlags.expense` vs `expenseRequiresApproval`) in `docs/02` before `P019`, `P050`, `P082`.
- Confirm canonical 12-value `linkType` strings in `docs/02` & `docs/03` before `P028`, `P034`, `P037`.
- Keep `project_counsels.engagementRole` distinct from `counsel_profiles.counselType`.

---

## 4. Locked Tech Stack (`docs/06` v1.2) & Core Guards

- **Frontend (`client/`):** React + TypeScript (strict) + Vite + Tailwind CSS + `shadcn/ui` (Radix mapped to the 8 `System_UI_Color_Palette` tokens; zero MUI) + Lucide React + React Router + TanStack Query + TanStack Table + React Hook Form + Zod + `Zustand` (ephemeral UI state only) + `date-fns` + `Recharts` (P083+, Navy/Gold) + Vitest + RTL + Playwright E2E + ESLint 9 + Prettier.
- **Backend (`server/`):** Node.js Active LTS (`26`, ESM `NodeNext`) + Express 5 + TypeScript (strict) + `tsx` + MongoDB Atlas (`ap-south-1`, replica set) + Mongoose + `decimal.js` + `Decimal128` (zero JS `Number` money math) + Zod + `bcryptjs` (supersedes `argon2`) + `jsonwebtoken` + `helmet`, `cors`, `cookie-parser`, `express-rate-limit` + `pino` + `pino-http` + `multer` + AWS S3 / Cloudflare R2 (`@aws-sdk/client-s3`; local private storage in dev) + `Playwright` HTML/CSS -> PDF in async workers (supersedes `pdfkit`) + `exceljs` + `InProcessJobQueue` (dev) / `BullMQ + Redis` (staging/prod) + Vitest + Supertest + ESLint 9 + Prettier.
- **Clean MVC Layout (`RC-09`):** Root holds `client/`, `server/`, `docs/`, `AGENTS.md`, `README.md`, optional `docker-compose.yml`, and root configs — zero `apps/`, `packages/`, `scripts/`, or root `e2e/` bloat.
- **Static Firm Badge (`RC-08`):** No multi-firm switcher dropdown.
- **Staff Ceiling (`RBAC-005`):** `Staff` `PAYMENT_PAY` is a hard panel ceiling (`403 PANEL_CEILING_DENIED`).

---

## 5. Known Windows / Repo Gotchas

1. Workspace path has a literal space (`c:/Users/inoce/Desktop/new project/`) — never use `%20`.
2. Use `npm.cmd` and `npx.cmd` in Windows PowerShell due to `ExecutionPolicy`.
3. Server ESM (`NodeNext`): use `.js` extensions on relative imports in `server/src/`, and keep `build:server` as `tsc && tsc-alias`.
4. Zod `4.6.7` optional booleans: use `z.preprocess(...)` + `z.boolean(...)`, never `z.coerce.boolean()`.
5. ESLint 9 flat-config under root `lint-staged`: keep `**/` glob prefixes in `server/eslint.config.js` and `client/eslint.config.js`.
6. Docker stays optional (`Option 1`); standard local dev runs on MongoDB Atlas + `STORAGE_PROVIDER=local` + `QUEUE_PROVIDER=inprocess`.
7. Once live MongoDB Atlas URI is added to `server/.env`, run `db:verify-rs`, `seed:dev` (twice), and `seed:reset`.
8. Exact env key name in `server/src/config/env.ts` is `COOKIE_SAMESITE` (no underscore between `SAME` and `SITE`).
9. `bcryptjs@^3.0.3` bundles its own ESM TypeScript types; `@hookform/resolvers@^7.1.0` supports `zod@^4.6.7` natively.
10. `loginSession.model.ts` lives in canonical `server/src/models/documents-audit/` (not `models/audit/`).

---

## 6. Current Progress Checkpoint (as of `P014` / `014.1`)

- **Committed History on `main`:**
  - `b1cfc9d` — `P001`–`P009` (`M0` complete, clean MVC scaffold, env, quality & test harness)
  - `e17451f` — `P010`–`P011` (`M1` / `DEMO 1` complete, CI/preview, API foundation)
  - `2f2338a` — `P012`–`P013` (DB foundation w/ 46-collection registry & 14 `$jsonSchema` validators, full 4-panel backend + client auth lifecycle)
- **Active Uncommitted Work:** `P014` / `014.1` (`In Review`) — `server/src/utils/tenantContext.ts`, `server/src/middlewares/tenantContext.ts`, `server/src/types/express.d.ts`, `server/tests/unit/tenantContext.test.ts`, `server/tests/integration/tenantContext.api.test.ts`.
- **Remaining in `P014`:** `014.2`–`014.4` (`Not Started`).
- **Observed Test File Surface:** `server/tests/` (`32` unit, `4` integration, `1` db, `3` helpers) · `client/tests/` (`4` unit, `1` e2e).
- **Live DB Status:** `server/.env` = `False`, `client/.env` = `False` (live MongoDB Atlas URI pending; `test:db`, `db:verify-rs`, `seed:dev`, `seed:reset` await configuration).
- **Next Milestone Sync Gate:** **`M2 / P020`** (`DEMO 2`).
- **Maintenance Rule:** Update this file, `docs/CODEBASE_MAP.md`, and `docs/phase-tracker.md` (plus replace those 3 living files in NotebookLM via Remove-old → Upload-new) at each major milestone boundary per **Rule No. 1**, avoiding noisy per-subphase churn.
