# Master 100-Phase Governance Tracker

> **System:** Multi-Firm Law Firm Management System & Legal Accounting ERP  
> **Source Execution Contract:** `docs/Multi_Firm_Law_Firm_Management_System_MERN_Development_Roadmap_v1.0.pdf` (`v1.0`, `2026-12-29`)  
> **Baseline Reference:** [01-project-baseline.md](file:///c:/Users/inoce/Desktop/new%20project/docs/01-project-baseline.md)  
> **RTM & 46-Collection Map:** [02-requirement-traceability-matrix.md](file:///c:/Users/inoce/Desktop/new%20project/docs/02-requirement-traceability-matrix.md)  
> **Business Processes & State Machines:** [03-business-processes-and-state-machines.md](file:///c:/Users/inoce/Desktop/new%20project/docs/03-business-processes-and-state-machines.md)  
> **Personas, Access Matrix & Journeys:** [04-personas-access-matrix-and-journeys.md](file:///c:/Users/inoce/Desktop/new%20project/docs/04-personas-access-matrix-and-journeys.md)  
> **IA, Design Spec & Prototype Blueprint:** [05-information-architecture-and-ui-spec.md](file:///c:/Users/inoce/Desktop/new%20project/docs/05-information-architecture-and-ui-spec.md)  
> **Solution Architecture & ADRs:** [06-solution-architecture-and-adrs.md](file:///c:/Users/inoce/Desktop/new%20project/docs/06-solution-architecture-and-adrs.md)  
> **Last Updated:** `2026-12-31`  
> **Status Legend:** `Not Started` · `In Progress` · `In Review` · `Blocked` · `Done`  
> **Tracker Schema (per Roadmap Sec. 10.3):** Includes `Phase ID`, `Milestone`, `Phase Title`, `Workstream`, `Dependencies`, `Status`, `Owner`, `Acceptance Gate Evidence`, and `Notes`. Extended execution fields (`PR / Commit`, `Migration / Index version`, `Demo gate`, `Known issues`, `Traceability`) are captured in `Acceptance Gate Evidence` / `Notes` as phases enter implementation.

> [!IMPORTANT]
> **Governance Reconciliation Applied in Phase `P002`**
> - **Repository layout (`RC-09`):** `P007` preserves the exact Roadmap PDF title (`Monorepo and blank project scaffolding`), but execution is **overridden** per Project Owner lock to a clean `client/` + `server/` MVC MERN structure (no `apps/` or `packages/`).
> - **Acyclic DAG Reconciliation (`P030`–`P088`):** The source Roadmap PDF contained shifted/self-referencing dependency typos across `P030`–`P088` (e.g., `P030` cited `P23-P30`, `P032` cited `P32`, `P039` cited `P40`, `P088` cited `P62-P63-P97`). All dependency entries below have been **reconciled into a strictly acyclic DAG** (every dependency `Pm` of `Pn` satisfies `m < n`); original PDF strings are preserved in **Section 4 — Dependency Reconciliation Log** for traceability.
> - **Demo gate placement clarity:** Roadmap Sec. 1.2 lists 11 milestones (`M0`–`M10`) and 11 demos (`DEMO 0`–`DEMO 10`), while Sec. 7 places both `DEMO 9` (`P098`) and `DEMO 10` (`P100`) inside `M10` with no separate inline `DEMO` label in `M9` (`P089`). Operational checkpoint: `M9` (`P089`) receives an internal milestone review before entering `M10` hardening.

---

## 1. Release Milestones (`M0` – `M10`) & Demo Exit Gates

| Milestone | Phase Range | Phase Count | Release Outcome | Client Demo Exit Gate | Status |
|---|---|---:|---|---|---|
| `M0` | `P001` – `P005` | 5 | Discovery and clickable UX | `DEMO 0` (`P005`): Approved user journeys and clickable prototype; no production data or security claim | `Done` (`P001`–`P005` complete) |
| `M1` | `P006` – `P010` | 5 | Architecture, blank repo and CI shell | `DEMO 1` (`P010`): Clean clone builds; responsive four-panel navigation shell (mock data/prototype) | `Done` (`P006`–`P010` complete) |
| `M2` | `P011` – `P020` | 10 | Secure multi-tenant foundation | `DEMO 2` (`P020`): Super Admin creates firm; Firm Admin signs in; tenant isolation passes | `In Progress` (`P011`–`P019` Done) |
| `M3` | `P021` – `P029` | 9 | Shared directory and global masters | `DEMO 3` (`P029`): Client/case search, duplicate warnings, restricted/private visibility across 3+ firms | `Not Started` |
| `M4` | `P030` – `P038` | 9 | Firm masters and project foundation | `DEMO 4` (`P038`): Create client profile, counsel, project, team, and appeal links end-to-end | `Not Started` |
| `M5` | `P039` – `P053` | 15 | Legal operations and documents | `DEMO 5` (`P053`): Hearings, cause list, conferences, drafting, expenses, and versioned files | `Not Started` |
| `M6` | `P054` – `P063` | 10 | Billable activity and invoice cycle | `DEMO 6` (`P063`): Draft/finalize invoice, GST/RCM note, half-up `roundOff`, activity lock, credit note | `Not Started` |
| `M7` | `P064` – `P069` | 6 | Client collection cycle | `DEMO 7` (`P069`): Receipt, TDS, multi-invoice allocation, outstanding, dynamic client ledger | `Not Started` |
| `M8` | `P070` – `P082` | 13 | Counsel payables and accounting | `DEMO 8` (`P082`): Installments, double-entry journals, ledgers, Accrual & Cash P&L | `Not Started` |
| `M9` | `P083` – `P089` | 7 | Reporting and platform controls | Role dashboards, 16/11/9 reports, PDF/Excel exports, and Super Admin governance *(no separate inline `DEMO` label in Roadmap Sec. 7 — internal review gate before `M10`)* | `Not Started` |
| `M10` | `P090` – `P100` | 11 | Hardening, data migration and go-live | `DEMO 9` (`P098`): Pre-production UAT showcase · `DEMO 10` (`P100`): Production walkthrough & formal handover | `Not Started` |

**Total:** **100 phases** (`P001`–`P100`), **400 sub-phases** (4 per phase).

---

## 2. Active Phase Sub-Phase Checklist (`P019` — Firm Settings, Numbering & Privacy Controls)

*(Prior phase `P018` — `018.1`–`018.4` — all `Done`, committed `d55ad26` on `main`, `2026-12-31`.)*

| Sub-phase ID | Title / Deliverable | Status | Artifact Link | Notes |
|---|---|---|---|---|
| `019.1` | `firm_settings` model, tenant repo & firm profile/operational settings APIs | `Done` | [firmSettings.model.ts](file:///c:/Users/inoce/Desktop/new%20project/server/src/models/platform/firmSettings.model.ts) · [firmSettings.repository.ts](file:///c:/Users/inoce/Desktop/new%20project/server/src/repositories/firmSettings.repository.ts) · [firmSettings.validation.ts](file:///c:/Users/inoce/Desktop/new%20project/server/src/validations/firmSettings.validation.ts) · [firmSettings.service.ts](file:///c:/Users/inoce/Desktop/new%20project/server/src/services/firmSettings.service.ts) · [firmSettings.controller.ts](file:///c:/Users/inoce/Desktop/new%20project/server/src/controllers/firmSettings.controller.ts) · [firmSettings.routes.ts](file:///c:/Users/inoce/Desktop/new%20project/server/src/routes/firmSettings.routes.ts) | Reviewed & passed (`TEN-03`, `OOS-11` singleton bank/GSTIN, `INR`/`Asia/Kolkata`/April (`4`), 7 default categories, `C22-05`/`RC-06` defaults, optimistic `version` `409`, `RBAC-007` masking, OpenAPI 3.1, `OOS-16`, `2026-12-31`) |
| `019.2` | `sequence_counters` model & atomic FY sequence allocator | `Done` | [sequenceCounter.model.ts](file:///c:/Users/inoce/Desktop/new%20project/server/src/models/documents-audit/sequenceCounter.model.ts) · [sequenceCounter.service.ts](file:///c:/Users/inoce/Desktop/new%20project/server/src/services/sequenceCounter.service.ts) · [firmSettings.service.ts](file:///c:/Users/inoce/Desktop/new%20project/server/src/services/firmSettings.service.ts) · [firmNumbering.api.test.ts](file:///c:/Users/inoce/Desktop/new%20project/server/tests/integration/firmNumbering.api.test.ts) | Reviewed & passed (`TEN-04`, `C16-11`, `D-08`, `scopeType: platform \| firm`, `currentValue` monotonic (`001` parity), April–March `Asia/Kolkata` FY reset, atomic `$inc`, cancelled-number permanent reservation, pairwise unique prefixes, OpenAPI 3.1, `2026-12-31`) |
| `019.3` | Approval & privacy toggle governance APIs | `Done` | [firmPolicyResolver.ts](file:///c:/Users/inoce/Desktop/new%20project/server/src/utils/firmPolicyResolver.ts) · [firmSettings.model.ts](file:///c:/Users/inoce/Desktop/new%20project/server/src/models/platform/firmSettings.model.ts) · [firmSettings.service.ts](file:///c:/Users/inoce/Desktop/new%20project/server/src/services/firmSettings.service.ts) · [firmSettings.routes.ts](file:///c:/Users/inoce/Desktop/new%20project/server/src/routes/firmSettings.routes.ts) · [firmSettingsGovernance.api.test.ts](file:///c:/Users/inoce/Desktop/new%20project/server/tests/integration/firmSettingsGovernance.api.test.ts) | Reviewed & passed (`TEN-05`, `C22-05` 5 approval flags & `RC-06` `allowGroupFinanceSummary`, prospective `effectiveFrom` scheduling, `TEN-008`/`TEN-009` opt-in gate, optimistic `409`, `canViewAuditDiffs` redaction, OpenAPI 3.1, `OOS-16`, `2026-12-31`) |
| `019.4` | Firm settings UI (`client/`) & two-firm exit-gate suite | `Done` | [FirmSettingsPage.tsx](file:///c:/Users/inoce/Desktop/new%20project/client/src/features/firm-settings/pages/FirmSettingsPage.tsx) · [firmSettingsApi.ts](file:///c:/Users/inoce/Desktop/new%20project/client/src/features/firm-settings/firmSettingsApi.ts) · [firmSettingsExitGate.test.ts](file:///c:/Users/inoce/Desktop/new%20project/server/tests/integration/firmSettingsExitGate.test.ts) · [FirmSettingsPage.test.tsx](file:///c:/Users/inoce/Desktop/new%20project/client/tests/unit/FirmSettingsPage.test.tsx) | Reviewed & passed (`/firm/settings` 4-tab Firm Admin UI, `OOS-11`, `C16-11`, `C22-05`, `RC-06`, `409` reload recovery, `OOS-16`, `RC-08`, two-firm exit-gate suite, `2027-01-01`) |

---

## 3. Master 100-Phase Execution Tracker (`P001` – `P100`)

| Phase ID | Milestone | Phase Title | Workstream | Dependencies | Status | Owner | Acceptance Gate Evidence | Notes |
|---|---|---|---|---|---|---|---|---|
| `P001` | `M0` | Source-of-truth revalidation and kickoff | Discovery & governance | None | `Done` | Development Lead (Principal Architect) | [01-project-baseline.md](file:///c:/Users/inoce/Desktop/new%20project/docs/01-project-baseline.md) (`2026-12-29`) | Passed review; `001.1`–`001.4` locked |
| `P002` | `M0` | Requirement traceability matrix | Discovery & governance | `P001` | `Done` | Development Lead (Principal Architect) | [02-requirement-traceability-matrix.md](file:///c:/Users/inoce/Desktop/new%20project/docs/02-requirement-traceability-matrix.md) (`2026-12-29`) | Passed review; 82 Req IDs, 44/44 collections, DAG fixed |
| `P003` | `M0` | Business process and domain mapping | Discovery & governance | `P001`, `P002` | `Done` | Development Lead (Principal Architect) | [03-business-processes-and-state-machines.md](file:///c:/Users/inoce/Desktop/new%20project/docs/03-business-processes-and-state-machines.md) (`2026-12-29`) | Passed review; 9/9 state machines, 7 paths, `linkType` locked |
| `P004` | `M0` | Personas, access matrix and user journeys | Discovery & governance | `P002`, `P003` | `Done` | Development Lead (Principal Architect) | [04-personas-access-matrix-and-journeys.md](file:///c:/Users/inoce/Desktop/new%20project/docs/04-personas-access-matrix-and-journeys.md) (`2026-12-29`) | Passed review; 16×6 (80 T / 16 N/A), 9-step engine, 20 tests |
| `P005` | `M0` | Information architecture and clickable prototype | UX & product | `P001`–`P004` | `Done` | Development Lead (Principal Architect) | [05-information-architecture-and-ui-spec.md](file:///c:/Users/inoce/Desktop/new%20project/docs/05-information-architecture-and-ui-spec.md) (`2026-12-29`) | **Milestone `M0` complete**; 49 routes, 12 screens, 8 tokens |
| `P006` | `M1` | Solution architecture and ADR sign-off | Architecture | `P001`–`P005` | `Done` | Development Lead (Principal Architect) | [06-solution-architecture-and-adrs.md](file:///c:/Users/inoce/Desktop/new%20project/docs/06-solution-architecture-and-adrs.md) (`2026-12-29`) | Passed review; 10 ADRs, 15 domains, clean MVC locked |
| `P007` | `M1` | Monorepo and blank project scaffolding | Engineering foundation | `P006` | `Done` | Development Lead (Principal Architect) | `007.1`–`007.4` Done (`.github/` governance, strict TS, `@/*`, clean MVC) (`2026-12-30`) | **Override (`RC-09`):** `client/` + `server/` MVC, NOT `apps/`/`packages/`; passed review |
| `P008` | `M1` | Local developer environment and service containers | Engineering foundation | `P007` | `Done` | Development Lead (Principal Architect) | `008.1`–`008.4` Done (`docker-compose`, providers, seeds, Zod `env.ts`, `README.md` handbook) (`2026-12-30`) | Atlas-first; optional parity Redis/MinIO + offline `local-mongo` profile; passed review |
| `P009` | `M1` | Code quality and test harness | Engineering foundation | `P007`, `P008` | `Done` | Development Lead (Principal Architect) | `009.1`–`009.4` Done (committed `b1cfc9d` on `main`, `2026-12-30`) | ESLint 9, Prettier, Husky, Vitest/Supertest/RTL/Playwright, V8 coverage, helpers & CI contract locked |
| `P010` | `M1` | CI/CD baseline and first deployable shell | Engineering foundation | `P006`–`P009` | `Done` | Development Lead (Principal Architect) | `010.1`–`010.4` Done (`DEMO 1` passed review, `2026-12-30`; committed `e17451f` on `main`) | **Milestone `M1` complete** |
| `P011` | `M2` | API application foundation | Backend foundation | `P006`–`P010` | `Done` | Development Lead (Principal Architect) | `011.1`–`011.4` Done (middleware, trace IDs, 18 codes, `pino`, validation, query controls, rate limit, OpenAPI 3.1) (`2026-12-30`) | Passed review; committed `e17451f` on `main` |
| `P012` | `M2` | MongoDB connection and document conventions | Database foundation | `P011` | `Done` | Development Lead (Principal Architect) | `012.1`–`012.4` Done (46-collection registry, 14 `$jsonSchema` validators, migrations, `test:db`) (`2026-12-30`) | Passed review; committed `2f2338a` on `main`; live Atlas `test:db` pending env URI |
| `P013` | `M2` | Authentication and secure session lifecycle | Identity & access | `P011`, `P012` | `Done` | Development Lead (Principal Architect) | `013.1`–`013.4` Done (full backend + client auth lifecycle, zero web-storage tokens) (`2026-12-30`) | Passed review; committed `2f2338a` on `main`; zero IP/device tracking (`OOS-16`) |
| `P014` | `M2` | Tenant context and firm isolation middleware | Identity & access | `P012`, `P013` | `Done` | Development Lead (Principal Architect) | `014.1`–`014.4` Done (passed review, `2026-12-31`; 200/200 server + 23/23 client tests) | Server-derived `firmId`, `BaseTenantRepository`, `SharedDirectoryRepository`, worker re-verification, and 3-firm attack matrix complete |
| `P015` | `M2` | Platform firm registry and Super Admin account | Identity & access | `P013`, `P014` | `Done` | Development Lead (Principal Architect) | `015.1`–`015.4` Done (passed review, `2026-12-31`; 222/222 server + 37/37 client tests) | `platform_firms` lifecycle, `platform_admins` governance, `OOS-16` audits, Firm Registry UI, and platform-vs-firm session isolation complete |
| `P016` | `M2` | Firm user and staff lifecycle | Identity & access | `P015` | `Done` | Development Lead (Principal Architect) | `016.1`–`016.4` Done (passed review, `2026-12-31`; 239/239 server + 50/50 client tests) | `L-07` firm-wise unique, single-firm session binding, anti-firm-switching (`RC-08`), SA admin provisioning, and `/firm/users` + `/firm/profile` UI complete |
| `P017` | `M2` | Role templates, 16 modules and user overrides | Identity & access | `P016` | `Done` | Development Lead (Principal Architect) | `017.1`–`017.4` Done (passed review, `2026-12-31`; 63/63 server + 16/16 client tests) | `C22-04`; respect `D-05` least-privilege seed; 16×6 matrix, overrides, `RBAC-007` redaction, 9-step engine & `requirePermission` complete |
| `P018` | `M2` | Project assignment and scoped dashboard access | Identity & access | `P017` | `Done` | Development Lead (Principal Architect) | `018.1`–`018.4` Done (passed review, `2026-12-31`; 70/70 server / 282 tests + 20/20 client / 77 tests) | `project_assignments` (`assignedAt`/`unassignedAt`), restrict-only overrides, live scoping, UI & `TEN-007` exit-gate security suite complete |
| `P019` | `M2` | Firm settings, numbering and privacy controls | Firm administration | `P015`–`P018` | `Done` | Development Lead (Principal Architect) | `019.1`–`019.4` Done (passed review, `2027-01-01`; 80/80 server / 313 tests + 22/22 client / 85 tests) | `C22-05` 5 flags; `RC-01`, `RC-06`, `D-08` |
| `P020` | `M2` | First secure multi-tenant vertical slice | Release milestone | `P014`–`P019` | `Not Started` | TBD | Pending | `DEMO 2` exit gate; `sequence_counters` `scopeType: platform \| firm` |
| `P021` | `M3` | Global reference master architecture | Shared directory | `P020` | `Not Started` | TBD | Pending | `RC-07` / `L-10` / `C16-04`; UQ `{masterType, parentId, normalizedName}` |
| `P022` | `M3` | Shared master request and approval workflow | Shared directory | `P021` | `Not Started` | TBD | Pending | Firm Admin submits Add/Edit requests only |
| `P023` | `M3` | Shared Client directory CRUD and profile fields | Shared directory | `P021`, `P022` | `Not Started` | TBD | Pending | `SC-0001` code (`C16-01`), `L-09` overrides |
| `P024` | `M3` | Shared Client duplicate detection and auto-fill | Shared directory | `P023` | `Not Started` | TBD | Pending | Soft warning only (never hard block) |
| `P025` | `M3` | Shared Client privacy and sharing-consent rules | Privacy & compliance | `P023`, `P024` | `Not Started` | TBD | Pending | `C22-06`; `sharingConsent` opt-out snapshot preservation rule; subject to `H-04` / `D-03` |
| `P026` | `M3` | Shared Case directory and case identity fields | Shared directory | `P021`–`P025` | `Not Started` | TBD | Pending | Pre-filing nullable case no./year; `C16-02` |
| `P027` | `M3` | Shared Case duplicate detection and restricted visibility | Privacy & compliance | `P026` | `Not Started` | TBD | Pending | `C16-03` key + `C22-01` `isRestricted`; `case_search_aliases` first-stage `$match` restricted filter; `H-05` |
| `P028` | `M3` | Case relationships, change requests and merge/archive | Shared directory | `P022`–`P027` | `Not Started` | TBD | Pending | `L-12` public appeal links; `shared_merge_history` |
| `P029` | `M3` | Shared directory end-to-end demo and security review | Release milestone | `P021`–`P028` | `Not Started` | TBD | Pending | `DEMO 3` exit gate (3+ firms) |
| `P030` | `M4` | Firm Client Profile and internal client code | Firm masters | `P023`–`P029` | `Not Started` | TBD | Pending | Reconciled DAG; `FA-CL-001` (`C16-01`), `L-09`, `client_profiles.contactOverrides` |
| `P031` | `M4` | Counsel Master and firm-private profile | Firm masters | `P020` | `Not Started` | TBD | Pending | Reconciled DAG; exclude `OOS-18`; `counsel_profiles.counselType` includes `junior` (6 values) |
| `P032` | `M4` | Counsel fee version CRUD and snapshots | Fee engine | `P031` | `Not Started` | TBD | Pending | Reconciled DAG; 6 heads only (`OOS-19`), `H-06` |
| `P033` | `M4` | Counsel fee resolver and fee override workflow | Fee engine | `P032` | `Not Started` | TBD | Pending | Reconciled DAG; `C22-02`, `C22-05`, `H-06` |
| `P034` | `M4` | Project Master core and internal File Number | Project management | `P019`, `P026`, `P030` | `Not Started` | TBD | Pending | Reconciled DAG; FY counter; `projects.representingPartyRole`; `project_clients` partial UQ `isPrimary`; `project_related_links` 12 types + optional `toSharedCaseId` |
| `P035` | `M4` | Project Clients, Primary Client and billing shares | Project management | `P034` | `Not Started` | TBD | Pending | Reconciled DAG; `L-02`, `H-01` / `D-01` |
| `P036` | `M4` | Project Counsels, roles and team assignment | Project management | `P031`, `P034`, `P035` | `Not Started` | TBD | Pending | Reconciled DAG; `engagementRole` distinct from `counselType` |
| `P037` | `M4` | Internal Project related-case / appeal relationships | Project management | `P028`, `P034` | `Not Started` | TBD | Pending | Reconciled DAG; `L-12` private appeal graph |
| `P038` | `M4` | Project dashboards, filters and first case journey | Release milestone | `P030`–`P037` | `Not Started` | TBD | Pending | Reconciled DAG; `DEMO 4` exit gate |
| `P039` | `M5` | Court Hearing transaction CRUD | Legal operations | `P036`, `P038` | `Not Started` | TBD | Pending | Reconciled DAG; exclude Item No./Time/`hearingOutcome` (`RC-02`); per-counsel `counselFeeLines[]` subdocs |
| `P040` | `M5` | Forum, bench and judge consistency at hearing | Legal operations | `P021`, `P039` | `Not Started` | TBD | Pending | Reconciled DAG; single Judge dropdown (`C16-02`) |
| `P041` | `M5` | Dual synopsis and client-shareable output | Legal operations | `P039`, `P040` | `Not Started` | TBD | Pending | Reconciled DAG; respect `D-06` |
| `P042` | `M5` | Upcoming hearings and dashboard feed | Legal operations | `P039`, `P040` | `Not Started` | TBD | Pending | Reconciled DAG; NO calendar UI/sync (`RC-04`, `OOS-03`), `D-09` |
| `P043` | `M5` | Cause List and printable daily court list | Legal operations | `P040`, `P042` | `Not Started` | TBD | Pending | Reconciled DAG; group `Forum / Court No. / Judge / Counsel` (`RC-02`) |
| `P044` | `M5` | Counsel Conferences CRUD | Legal operations | `P033`, `P036`, `P038` | `Not Started` | TBD | Pending | Reconciled DAG; per-counsel `counselFeeLines[]` subdocs; `startTime`/`endTime`/`durationMinutes`; `mode` (`chamber\|court\|online\|phone\|other`) |
| `P045` | `M5` | Unified project activity timeline | Legal operations | `P039`, `P044` | `Not Started` | TBD | Pending | Reconciled DAG; `P046`/`P048` plug into timeline adapter |
| `P046` | `M5` | Drafting and Settling task management | Drafting & expenses | `P036`, `P038` | `Not Started` | TBD | Pending | Reconciled DAG; `1x/2x/3x` multiplier; `drafting_activities` `documentType` + `documentDetails` + `workType` |
| `P047` | `M5` | Drafting fee date resolver integration | Fee engine | `P033`, `P046` | `Not Started` | TBD | Pending | Reconciled DAG; `C22-02` Completion/Finalized Date, `H-06` |
| `P048` | `M5` | Internal activities, meetings and work notes | Legal operations | `P038` | `Not Started` | TBD | Pending | Reconciled DAG; nullable `projectId` (mandatory iff expense linked) + `startTime`/`endTime` |
| `P049` | `M5` | Expense categories and expense CRUD | Drafting & expenses | `P038` | `Not Started` | TBD | Pending | Reconciled DAG; `L-06`, `RC-03` (excluded fields absent) |
| `P050` | `M5` | Expense approval and P&L eligibility | Approvals | `P019`, `P049` | `Not Started` | TBD | Pending | Reconciled DAG; `RC-01` / `C22-05` default OFF |
| `P051` | `M5` | Secure document upload and object storage | Documents | `P011`, `P014`, `P020` | `Not Started` | TBD | Pending | Private object storage; polymorphic `documents` (`RC-03`) |
| `P052` | `M5` | Document versions, visibility and manual sharing | Documents | `P051` | `Not Started` | TBD | Pending | Reconciled DAG; no client portal (`OOS-01`) |
| `P053` | `M5` | Daily operations integrated demo and regression | Release milestone | `P039`–`P052` | `Not Started` | TBD | Pending | Reconciled DAG; `DEMO 5` exit gate |
| `P054` | `M6` | Billable Activity wrapper and source mapping | Billing | `P044`, `P047`, `P049`, `P050` | `Not Started` | TBD | Pending | Reconciled DAG; `L-03`; single UQ `{firmId, sourceType, sourceId, sourceLineId}` (no dup index) |
| `P055` | `M6` | Fee snapshot to billable activity conversion | Billing | `P033`, `P047`, `P054` | `Not Started` | TBD | Pending | Reconciled DAG; separate client billable vs. counsel payable (`L-03`) |
| `P056` | `M6` | Invoice draft and unbilled activity picker | Billing | `P035`, `P054`, `P055` | `Not Started` | TBD | Pending | Reconciled DAG; `L-01`, `L-02`, `H-01` / `D-01` |
| `P057` | `M6` | Project client share snapshot and invoice validation | Billing | `P035`, `P056` | `Not Started` | TBD | Pending | Reconciled DAG; `L-02`, `H-01` / `D-01` |
| `P058` | `M6` | GST master, SAC and tax classification | Finance & tax | `P019`, `P056` | `Not Started` | TBD | Pending | Reconciled DAG; `tax_rate_masters` versioned GST/SAC + `invoices.placeOfSupplyStateCode`; `H-02`, `H-03` |
| `P059` | `M6` | Invoice calculation engine: GST, RCM and rounding | Finance & tax | `P057`, `P058` | `Not Started` | TBD | Pending | Reconciled DAG; `C22-03`, `H-03` CA golden fixtures |
| `P060` | `M6` | Invoice finalize approval, activity lock and number allocation | Billing | `P019`, `P057`, `P059` | `Not Started` | TBD | Pending | Reconciled DAG; `C22-05` ON, `L-11`, ACID + idempotency |
| `P061` | `M6` | Invoice cancellation and activity release | Billing | `P060` | `Not Started` | TBD | Pending | Reconciled DAG; reserved invoice number |
| `P062` | `M6` | Credit notes and invoice adjustments | Finance & tax | `P060` | `Not Started` | TBD | Pending | Reconciled DAG; `C22-05` ON, `D-08` CN numbering |
| `P063` | `M6` | Invoice PDF, numbering and client billing demo | Release milestone | `P054`–`P062` | `Not Started` | TBD | Pending | Reconciled DAG; `DEMO 6` exit gate; clean PDF (`OOS-17`) |
| `P064` | `M7` | Client receipt capture and payment modes | Receivables | `P060`, `P063` | `Not Started` | TBD | Pending | Reconciled DAG; FY receipt number; no gateway/bounce (`OOS-05`/`09`) |
| `P065` | `M7` | Client payment TDS and gross/net rules | Receivables | `P064` | `Not Started` | TBD | Pending | Reconciled DAG; `L-05`, `H-07` |
| `P066` | `M7` | Multi-invoice allocation engine | Receivables | `P062`, `P064`, `P065` | `Not Started` | TBD | Pending | Reconciled DAG; `D-04` third-party payer hold |
| `P067` | `M7` | No advance/unallocated and no-overpayment controls | Receivables | `P066` | `Not Started` | TBD | Pending | Reconciled DAG; `L-04`, `OOS-14` |
| `P068` | `M7` | Client refunds, reversals and receipt correction | Receivables | `P066`, `P067` | `Not Started` | TBD | Pending | Reconciled DAG; immutable linked reversal |
| `P069` | `M7` | Client ledger, receipt PDFs and collections demo | Release milestone | `P064`–`P068` | `Not Started` | TBD | Pending | Reconciled DAG; `DEMO 7` exit gate; dynamic opening balance (`RC-05`) |
| `P070` | `M8` | Counsel payable calculation and activity snapshots | Counsel payables | `P033`, `P047`, `P055` | `Not Started` | TBD | Pending | Reconciled DAG; `L-03`; `counselFeeRecognition` 1-to-1 idempotent accrual + payout cap ≤ accrued payable |
| `P071` | `M8` | Counsel payment installments and payout lifecycle | Counsel payables | `P070` | `Not Started` | TBD | Pending | Reconciled DAG; 1 counsel + 1 project/payout; Staff blocked |
| `P072` | `M8` | Counsel payout TDS, reversals and adjustments | Counsel payables | `P071` | `Not Started` | TBD | Pending | Reconciled DAG; `C22-05` adj. ON, `H-07` |
| `P073` | `M8` | Expense settlement and accounting recognition | Accounting | `P049`, `P050` | `Not Started` | TBD | Pending | Reconciled DAG; `L-06`, `H-08` |
| `P074` | `M8` | Chart of Accounts and account mapping | Accounting | `P019`, `P072`, `P073` | `Not Started` | TBD | Pending | Reconciled DAG; `D-07` / `H-02` CA sign-off |
| `P075` | `M8` | Journal engine and immutable double-entry posting | Accounting | `P074` | `Not Started` | TBD | Pending | Reconciled DAG; `sourceType` incl. `counselFeeRecognition`; 1-to-1 idempotent accrual; balanced `Decimal128` |
| `P076` | `M8` | Invoice, tax and credit-note journal templates | Accounting | `P060`, `P062`, `P075` | `Not Started` | TBD | Pending | Reconciled DAG; `H-02` RCM liability |
| `P077` | `M8` | Client payment and allocation journal templates | Accounting | `P066`, `P068`, `P075` | `Not Started` | TBD | Pending | Reconciled DAG |
| `P078` | `M8` | Counsel payment, expense and adjustment journal templates | Accounting | `P072`, `P073`, `P075` | `Not Started` | TBD | Pending | Reconciled DAG; `counselFeeRecognition` template + payout cap ≤ accrued payable |
| `P079` | `M8` | Financial corrections, approvals and accounting period controls | Approvals & accounting | `P075`–`P078` | `Not Started` | TBD | Pending | Reconciled DAG; `financial_periods` close/reopen lock (`H-09`) |
| `P080` | `M8` | Client, Counsel and Project ledgers | Accounting | `P076`–`P079` | `Not Started` | TBD | Pending | Reconciled DAG; `RC-05` / `OOS-10` dynamic opening balance |
| `P081` | `M8` | Accrual P&L and project profitability | Accounting | `P076`, `P078`, `P080` | `Not Started` | TBD | Pending | Reconciled DAG; `H-08`, GST excluded |
| `P082` | `M8` | Cash P&L, TDS lines and finance demo | Release milestone | `P070`–`P081` | `Not Started` | TBD | Pending | Reconciled DAG; `DEMO 8`; Cash P&L expense filter enforces `approvalStatus` per `approvalFlags.expense` |
| `P083` | `M9` | Report query framework and report catalogue | Reporting | `P080`–`P082` | `Not Started` | TBD | Pending | Reconciled DAG; 16/11/9 reports |
| `P084` | `M9` | Operational reports and activity history exports | Reporting | `P053`, `P083` | `Not Started` | TBD | Pending | Reconciled DAG; NO IP/device data (`OOS-16`) |
| `P085` | `M9` | Financial reports and receivable/payable registers | Reporting | `P080`–`P083` | `Not Started` | TBD | Pending | Reconciled DAG; NO ageing (`OOS-15`); `H-12` |
| `P086` | `M9` | Dashboards and role-specific KPIs | Reporting | `P083`–`P085` | `Not Started` | TBD | Pending | Reconciled DAG; 10/8/7 KPIs + opt-in group summary (`RC-06`) |
| `P087` | `M9` | PDF/Excel export jobs and report file delivery | Reporting | `P051`, `P083`–`P085` | `Not Started` | TBD | Pending | Reconciled DAG; clean `.xlsx` + PDF, no bulk ZIP |
| `P088` | `M9` | Notifications and in-app task indicators | Platform services | `P050`, `P060`, `P083` | `Not Started` | TBD | Pending | Reconciled DAG; in-app bell only (`OOS-07`) |
| `P089` | `M9` | Super Admin governance and platform controls | Platform governance | `P020`–`P029`, `P086` | `Not Started` | TBD | Pending | `RC-06`, `RC-07`; internal `M9` review gate (no inline `DEMO` label in Roadmap Sec. 7) |
| `P090` | `M10` | Security hardening and privacy review | Security | `P014`, `P025`, `P029`, `P054`, `P089` | `Not Started` | TBD | Pending | OWASP review, pen tests, `H-10` retention |
| `P091` | `M10` | Performance, accessibility and resilience testing | Quality & operations | `P090` | `Not Started` | TBD | Pending | `H-11` restore drill, `H-13` SLOs, WCAG contrast |
| `P092` | `M10` | Integration regression and automated E2E suite | Quality & operations | `P018`, `P029`, `P038`, `P053`, `P063`, `P069`, `P089`, `P091` | `Not Started` | TBD | Pending | Playwright multi-firm + CA golden fixtures |
| `P093` | `M10` | Legacy data assessment and migration mapping | Data migration | `P001`, `P002`, `P030`, `P038` | `Not Started` | TBD | Pending | `H-14` source quality; `H-04` consent evidence |
| `P094` | `M10` | Migration cleansing, deduplication and tooling | Data migration | `P093` | `Not Started` | TBD | Pending | Idempotent dry-run scripts (`OOS-06`) |
| `P095` | `M10` | Migration rehearsal and financial reconciliation | Data migration | `P094` | `Not Started` | TBD | Pending | Two-firm staging rehearsal + CA sign-off |
| `P096` | `M10` | User training, firm onboarding and adoption readiness | Adoption & training | `P020`, `P029`, `P038`, `P053`, `P063`, `P069`, `P082` | `Not Started` | TBD | Pending | `D-05` role template setup; 4-panel guides |
| `P097` | `M10` | Independent security review and disaster recovery rehearsal | Security & resilience | `P090`–`P092` | `Not Started` | TBD | Pending | `H-11` RPO/RTO verification |
| `P098` | `M10` | Client UAT, pilot firms and sign-off | Release readiness | `P092`–`P097` | `Not Started` | TBD | Pending | `DEMO 9` exit gate; ≥2 pilot firms |
| `P099` | `M10` | Production deployment, migration and go-live rehearsal | Release readiness | `P098` | `Not Started` | TBD | Pending | India-region MongoDB Atlas replica set; go/no-go |
| `P100` | `M10` | Go-live, hypercare and controlled handover | Release readiness | `P099` | `Not Started` | TBD | Pending | `DEMO 10` exit gate; formal production handover |

---

## 4. Roadmap PDF Dependency Reconciliation Log (`P030` – `P088`)

To preserve full traceability to `Multi_Firm_Law_Firm_Management_System_MERN_Development_Roadmap_v1.0.pdf`, the exact PDF-to-logical DAG corrections applied in Section 3 are recorded below:

| Phase Range | Source Roadmap PDF Issue | Logical Acyclic DAG Fix Applied |
|---|---|---|
| `P030` – `P038` | Self-referencing dependencies (`P23-P30`, `P20-P31`, `P32`, `P33`, `P31-P34`, `P35`, `P35-P36`, `P35-P37`, `P31-P38`). | Removed self/forward references; wired strictly to prior phases (`P023`–`P029` → `P030`, `P020` → `P031` → `P032` → `P033`, etc., culminating in `P030`–`P037` → `P038`). |
| `P039` – `P053` | Shifted forward by +1 phase (`P40`, `P41`, `P41-P42`, `P41-P43`, `P44`, `P40-P44`, `P41-P46`, `P47`, `P33-P34-P48`, `P47-P49`, `P40-P50`, `P19-P51`, `P53`, `P41-P54`). | Re-aligned strictly backward (`P036, P038` → `P039` … `P039`–`P052` → `P053`). `P045` timeline builds on `P039, P044` with `P046`/`P048` plugging into its adapter. |
| `P054` – `P063` | Shifted forward by +1 to +2 (`P34-P49-P56`, `P56-P57`, `P36-P58`, `P58-P59`, `P60`, `P59-P61`, `P62`, `P62-P63`, `P56-P64`). | Re-aligned to real data-flow predecessors (`P044, P047, P049, P050` → `P054` → `P055` → `P056` … `P054`–`P062` → `P063`). |
| `P064` – `P069` | Shifted forward by +2 (`P66`, `P67`, `P67-P68`, `P69`, `P68-P70`, `P67-P71`). | Re-aligned to billing outputs (`P060, P063` → `P064` → `P065` → `P066` → `P067` → `P068` → `P069`). |
| `P070` – `P082` | Shifted forward by +5 to +6 (`P76`, `P77`, `P51-P52`, `P78-P79`, `P81`, `P66-P72-P82`, `P68-P71-P83`, `P77-P80-P82`, `P82-P85`, `P84-P87`, `P86-P87`, `P76-P88`). | Re-aligned (`P070` → `P071` → `P072`; `P049, P050` → `P073`; `P019, P072, P073` → `P074` → `P075` → `P076`–`P078` → `P079` → `P080` → `P081` → `P082`). |
| `P083` – `P088` | Shifted forward by +6 to +9 (`P89`, `P90`, `P89-P91`, `P90-P92`, `P90-P93`, `P62-P63-P97`). | Re-aligned (`P080`–`P082` → `P083` → `P084`/`P085`/`P087` → `P086`; `P050, P060, P083` → `P088`). |
| `P089` | Clean (`P20-P29`); enhanced with `P086` for opt-in group finance KPIs. | Noted that Roadmap Sec. 7 contains no inline `DEMO` label at `P089` (`DEMO 9` sits at `P098` in `M10`, `DEMO 10` at `P100` in `M10`). |
