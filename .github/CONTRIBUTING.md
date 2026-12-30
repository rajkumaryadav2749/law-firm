# Contributing Guide & Repository Governance

> Multi-Firm Law Firm Management System & Legal Accounting ERP (`client/` + `server/` Clean MVC MERN).

---

## 1. Mandatory Pre-Work Rule

Before writing code or opening a PR for **any** phase or sub-phase:

1. Read [AGENTS.md](../AGENTS.md) in full.
2. Read the target phase's row and `Notes` column in [docs/phase-tracker.md](../docs/phase-tracker.md).
3. Read the relevant sections of `docs/01-project-baseline.md`, `docs/02-requirement-traceability-matrix.md`, and `docs/06-solution-architecture-and-adrs.md` (plus `docs/03`–`05` when touching workflows, RBAC, or UI).
4. Execute **strictly one sub-phase at a time** — zero unapproved scope creep and zero changes to the 4 authoritative source PDFs inside `docs/`.

---

## 2. Branching Strategy

| Branch | Purpose | Rules |
|---|---|---|
| `main` | Protected, always-green, production-ready branch | No direct pushes; no force pushes; PR + required checks only |
| `develop` *(optional when team > 1)* | Protected integration branch for multi-developer sprints | PR + required checks only; promoted to `main` at milestone/demo gates |
| `feat/pXXX-Y-short-slug` | Single sub-phase feature work (e.g., `feat/p012-1-mongoose-connection`) | Branch from `main` (or `develop`); delete after merge |
| `fix/pXXX-Y-short-slug` | Targeted bug or security fix (e.g., `fix/p014-tenant-guard`) | Include regression test reproducing the defect |
| `docs/pXXX-Y-short-slug` | Documentation / governance updates (e.g., `docs/p007-4-governance`) | Keep concise and aligned with `docs/01`–`06` |
| `chore/...` · `test/...` | Tooling, dependency, or test-only maintenance | Zero unrelated behavioral changes |

---

## 3. GitHub Branch Protection Checklist (`main` & `develop`)

Apply these exact settings in **GitHub → Settings → Branches → Branch protection rules** (required check names match the exact job display names in [.github/workflows/ci.yml](./workflows/ci.yml)):

### `main` (and `staging` release branches)
- [ ] **Require a pull request before merging:**
  - Minimum **1** approving review for standard changes.
  - Minimum **2** approving reviews including `@security-lead` / `@tech-lead` (via [CODEOWNERS](./CODEOWNERS)) for `AGENTS.md`, `server/src/middlewares/`, `server/src/repositories/`, `server/src/models/`, `server/src/services/`, `server/src/utils/`, `server/tests/`, and `client/src/routes/`.
- [ ] **Dismiss stale pull request approvals** when new commits are pushed.
- [ ] **Require review from Code Owners.**
- [ ] **Require status checks to pass before merging** (select exact GitHub Actions check names from `CI Quality Gate`):
  - **`Quality & Build`** *(runs `lint`, `format:check`, `typecheck`, `test:coverage` incl. `test`, `build`, and `audit`)*
  - **`E2E (Chromium)`** *(runs headless Chromium Playwright suite against built `client/dist/`)*
- [ ] **Require branches to be up to date** before merging.
- [ ] **Require conversation resolution** before merging.
- [ ] **Require linear history** (squash merge or rebase merge preferred).
- [ ] **Block force pushes and branch deletions** (enforce on admins for release tags).
- [ ] **Preview gate check** *(for milestone/UI PRs once hosting is connected)*: verify non-production preview API `/api/v1/health/live` and preview web route return HTTP `200` (see Section 6).

### `develop` *(when team > 1)*
- [ ] Require PR (minimum **1** approval), dismiss stale reviews, require status checks **`Quality & Build`** and **`E2E (Chromium)`**, require conversation resolution, and block force pushes and branch deletions.

---

## 4. Semantic / Conventional Commits Standard

All commits MUST follow:

```text
<type>(<scope>): <imperative lowercase summary>
```

Optional phase/sub-phase reference in scope or footer (example: `feat(p012.1): configure mongodb atlas connection and replica set checks`).

### Allowed Types
| Type | When to Use |
|---|---|
| `feat` | New user-facing or API capability |
| `fix` | Bug, calculation, or security fix |
| `docs` | Documentation, ADRs, tracker, or governance templates |
| `style` | Formatting only (no logic change) |
| `refactor` | Internal restructuring without behavior change |
| `perf` | Query, index, or rendering performance improvement |
| `test` | Unit, integration, security, or E2E tests |
| `build` | Build system, TypeScript config, or bundler changes |
| `ci` | CI/CD workflow configuration |
| `chore` | Tooling, ignores, or routine maintenance |
| `revert` | Revert a previous commit |

### Allowed Scopes
`root`, `docs`, `client`, `server`, `auth`, `tenant`, `shared`, `clients`, `counsels`, `projects`, `court`, `drafting`, `expenses`, `documents`, `billing`, `payments`, `accounting`, `reports`, `audit`, `deps`, or a phase/sub-phase tag (`p007.4`, `p012.1`, etc.).

### Breaking Changes & Hygiene
- Mark breaking API/schema changes with `!` after scope (e.g., `feat(billing)!: ...`) **and** include a `BREAKING CHANGE:` footer with migration/rollback steps.
- Keep commits small and strictly scoped to a single sub-phase.
- **Never commit** `.env` files, secrets, credentials, `node_modules/`, `dist/`, `server/.private-storage/`, or `server/storage/`.
- On Windows PowerShell where `npm.ps1` is blocked, run npm commands via `npm.cmd`.

---

## 5. Testing & CI Quality-Gate Policy

### Zero Flaky Tests Rule
- Freeze clocks deterministically using `withFrozenClock()` / `toIstDateString()` / `getIndianFinancialYear()` in `server/tests/helpers/clock.ts` (`Asia/Kolkata` safe; never depend on the host machine's wall-clock timezone).
- Isolate MongoDB-backed integration suites using `connectIsolatedTestDb()` in `server/tests/helpers/testDb.ts` (unique `erp_test_<suite>_<token>` database per suite, replica-set verified, dropped in `cleanup()` strictly under the `erp_test_` guard).
- Isolate filesystem tests inside OS temp directories (`os.tmpdir()`) and clean them up in `afterEach`.
- Avoid shared mutable module state, order-dependent tests, and arbitrary `sleep()` waits — poll explicit terminal conditions with bounded timeouts or await deterministic promises.

### Zero Skipped Critical Tests Rule
- `it.skip`, `test.skip`, `describe.skip`, and `.only` are **prohibited** on tenant-isolation, authentication/RBAC, money/`Decimal128`/accounting, date-only/IST, shared-directory privacy (`sharingConsent`, `case_search_aliases`), and data-migration tests.
- Playwright enforces `forbidOnly: Boolean(process.env.CI)` in `client/playwright.config.ts`.
- Any temporary quarantine of a non-critical UI flake requires a linked issue ID, owner, and expiry date, approved by `@tech-lead` during PR review (zero silent skips).

### Offline vs. Live-DB Suite Separation (`0` Skipped Policy)
- **`npm run test` / `npm run test:coverage`:** Deterministic offline unit, helper, RTL, and Supertest smoke suites. Must ALWAYS run with **`0` skipped tests** and zero external network/DB dependency.
- **`test:db` *(introduced with `P012` MongoDB integration suites)*:** Live MongoDB replica-set tests executed via `connectIsolatedTestDb()`. In CI (and when `REQUIRE_TEST_DB=true`), missing `MONGODB_TEST_URI` / `MONGODB_URI` MUST **fail loudly** instead of skipping.

### Required CI Checks Contract (`P010.1` GitHub Actions)
Every PR targeting `main` (or `staging`) MUST pass all 8 automated checks before merge:

| # | Check Command | Gate Purpose |
|---:|---|---|
| 1 | `npm run lint` | ESLint 9 (`0` errors, `0` warnings), import sorting, and `client`/`server`/MVC import boundaries |
| 2 | `npm run format:check` | Prettier formatting parity across `client/`, `server/`, and root configs |
| 3 | `npm run typecheck` | Strict TypeScript (`tsconfig.json` + `tsconfig.test.json`) across `server/` and `client/` |
| 4 | `npm run test` | Offline Vitest/Supertest/RTL suites (`0` skipped) |
| 5 | `npm run test:coverage` | V8 coverage report (`text`, `lcov`, `json-summary`) enforcing baseline thresholds |
| 6 | `npm run build` | Production compilation (`server/dist/` and `client/dist/`, zero test leakage) |
| 7 | `npm run test:e2e` | Headless Chromium Playwright smoke/E2E suite against built `client/` preview |
| 8 | `npm run audit` | High/critical dependency vulnerability gate across root, `server/`, and `client/` |

---

## 6. Four-Environment Separation & Preview Deployment Baseline (`010.2` – `010.3`)

### Environment Separation Matrix (`ADR-010`, synced with `env.ts`)

| Dimension | `local` | `development` | `staging` *(incl. preview)* | `production` |
|---|---|---|---|---|
| **MongoDB Atlas** | Isolated dev DB (`law_firm_erp_dev`) or offline `local-mongo` `rs0` | Shared team dev Atlas cluster (`ap-south-1`), non-prod DB only | Dedicated staging Atlas cluster (`ap-south-1`); **zero** real client PII | Isolated prod Atlas replica set (`ap-south-1`), daily snapshots + PITR (`H-11`) |
| **Storage Provider** | `local` (`server/storage/`) or optional MinIO | `local` or private dev S3/R2 bucket | `s3` (private bucket only; no public access) | `s3` (private versioned India-region bucket; IAM least privilege) |
| **Queue Provider** | `inprocess` | `inprocess` or optional local Redis | `redis` (TLS `rediss://`) | `redis` (managed TLS `rediss://` + `Playwright` worker) |
| **Cookies & CORS** | `COOKIE_SECURE=false`, `localhost:5173` | `COOKIE_SECURE=false`, dev origins | `COOKIE_SECURE=true`, `TRUST_PROXY=true`, exact HTTPS origins | `COOKIE_SECURE=true`, `TRUST_PROXY=true`, exact HTTPS origins only |
| **`ENABLE_OPENAPI_DOCS`** | `true` | `true` | `true` | **`false`** *(enforced by Zod)* |
| **`VITE_SHOW_PROTOTYPE_BANNER`** | `true` | `true` | `true` *(preview / `DEMO 1`)* | **`false`** *(enforced by Zod)* |
| **Secrets Management** | Local gitignored `.env` (`seed:dev` blocked on `prod`/`live`) | Individual gitignored `.env` / dev secret vault | Hosting secret manager (`sync: false` in `render.yaml`); unique random keys | Dedicated prod secret manager / KMS; zero reuse from dev/staging |

*(Hard isolation rule: NEVER share MongoDB databases, S3/R2 buckets, Redis instances, `JWT_*_SECRET` values, or `FIELD_ENCRYPTION_KEY` across any two environments.)*

### Non-Production Preview Blueprint ([render.yaml](../render.yaml)) & Smoke-Test Procedure
- `render.yaml` is a **declarative, non-production preview blueprint** (`autoDeploy: false`, `sync: false` placeholders only — **zero** auto-generated secrets and **zero** live cloud service provisioned until connected manually).
- Because preview runs with `NODE_ENV=staging` (enforced by `server/src/config/env.ts`), supply isolated staging/preview values for `MONGODB_URI`, `CORS_ORIGIN`, `FIELD_ENCRYPTION_KEY`, all 4 distinct `JWT_*_SECRET` keys, `S3_*`, `REDIS_URL`, and `VITE_API_BASE_URL` before first deploy.
- **Production residency note:** Production hosting MUST run in an India-resident region (`ap-south-1` per `ADR-010`), NOT the non-production Render preview `singapore` region.
- **Preview Smoke-Test Checklist (after manual deploy):**
  1. `GET https://<preview-api-host>/api/v1/health/live` → HTTP `200`, JSON `{ "success": true, "data": { "status": "ok", ... } }`, no `x-powered-by` header.
  2. `GET https://<preview-web-host>/` → HTTP `200`, page title `Multi-Firm Law Firm Management System`, `SCAFFOLDING · NON-PRODUCTION` pill visible, warm `#F5F3EE` canvas rendered, zero console/page errors.
  3. Confirm SPA deep-link rewrite serves `index.html` with HTTP `200` on a client route.
