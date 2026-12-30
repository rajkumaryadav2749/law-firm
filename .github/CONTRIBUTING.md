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

## 3. Recommended GitHub Branch Protection Policy

Apply these settings when the remote GitHub repository is connected (CI checks are wired in Sub-phase `010.1`):

### `main` (and `staging` release branches)
- **Require a pull request before merging:**
  - Minimum **1** approving review for standard changes.
  - Minimum **2** approving reviews including `@security-lead` / `@tech-lead` (via [CODEOWNERS](./CODEOWNERS)) for `AGENTS.md`, `server/src/middlewares/`, `server/src/repositories/`, `server/src/models/`, `server/src/services/`, `server/src/utils/`, `server/tests/`, and `client/src/routes/`.
- **Dismiss stale pull request approvals** when new commits are pushed.
- **Require review from Code Owners.**
- **Require status checks to pass before merging** *(wired in `010.1`)*: `lint`, `format:check`, `typecheck`, `test`, `test:coverage`, `build`, `test:e2e`, `audit`.
- **Require branches to be up to date** before merging.
- **Require conversation resolution** before merging.
- **Require linear history** (squash merge or rebase merge preferred).
- **Block force pushes and branch deletions** (enforce restrictions on admins for release tags).

### `develop` *(when used)*
- Require PR (minimum 1 approval), dismiss stale reviews, require status checks (`typecheck`, `lint`, `test`, `build`), block force pushes and branch deletions.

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
