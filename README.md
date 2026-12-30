# Multi-Firm Law Firm Management System & Legal Accounting ERP

A centralized, multi-tenant **MERN** legal practice management and accounting ERP for independent Indian law firms and affiliated chambers. One web application and one logical **MongoDB Atlas (`ap-south-1`)** database serve multiple independent firms (`3–4` initial, architected for `40+` without early sharding) across **4 panels** (`Super Admin`, `Firm Admin`, `User`, `Staff`), with strict server-side `firmId` isolation, a deliberately scoped Shared Directory, and `Decimal128` double-entry accounting.

---

## Technology Stack

| Layer | Locked Choice |
|---|---|
| **Frontend (`client/`)** | React 19 + TypeScript (strict) + Vite + Tailwind CSS + `shadcn/ui` (Radix UI) + Lucide React (`tokens.css` 8-token palette only; zero MUI) + React Router + TanStack Query + TanStack Table + React Hook Form + Zod + Zustand *(optional, UI-only)* + `date-fns` (`Asia/Kolkata` safe) + Recharts *(optional, `P083+`)* + Axios |
| **Backend (`server/`)** | Node.js Active LTS (`26`, see `.nvmrc`) + Express 5 + TypeScript (strict) + `tsx` + MongoDB Atlas (`ap-south-1`, replica set) + Mongoose ODM + Zod (+ OpenAPI 3.1) |
| **Money, Storage & Exports** | `decimal.js` + BSON `Decimal128` · `multer` + Pluggable `StorageProvider` (local private / `@aws-sdk/client-s3` for AWS S3, Cloudflare R2, MinIO) · `Playwright` (HTML/CSS → PDF in async worker) · `exceljs` |
| **Auth, Logs & Jobs** | `bcryptjs` + `jsonwebtoken` (dual-issuer, rotating HttpOnly refresh cookies) + `helmet` + `cors` + `cookie-parser` + `express-rate-limit` · `pino` + `pino-http` · Pluggable `JobQueueProvider` (`InProcessJobQueue` dev / `BullMQ + Redis` prod) |
| **Quality & Testing** | Vitest · Supertest · React Testing Library · Playwright (E2E) · ESLint · Prettier |

---

## Repository Structure (Clean `client/` + `server/` MVC)

Per explicit architecture lock (`RC-09` / `ADR-001`), this repository uses **independent `client/` and `server/` npm packages** orchestrated via `--prefix` scripts from a thin root `package.json` — **no** `apps/` or `packages/` monorepo bloat.

```text
multi-firm-law-firm-erp/
├── .editorconfig
├── .gitignore
├── .nvmrc                # Node.js Active LTS major (26)
├── .github/              # CODEOWNERS, PR/issue templates & CONTRIBUTING.md
├── AGENTS.md             # Mandatory agent & engineering rulebook (Pre-P012 locked)
├── docker-compose.yml    # Optional parity services (Redis, MinIO, offline local-mongo)
├── package.json          # Thin root script orchestrator (no dependencies / no workspaces)
├── README.md
├── docs/                 # Locked specifications, ADRs, phase tracker & 4 authoritative PDFs
├── client/               # React 19 + TypeScript (strict) + Vite + Tailwind CSS v4
└── server/               # Node.js 26 + Express 5 + TypeScript (strict) Clean MVC + Services
```

---

## Quickstart From Clean Checkout (Windows, macOS & Linux)

> **Windows PowerShell Note:** If `ExecutionPolicy` blocks `npm.ps1`, run **`npm.cmd`** instead of `npm` for every command below. On **macOS / Linux**, use standard `npm`.

### 1. Prerequisites & Tool Verification
- **Node.js** `>= 26.0.0` (Active LTS pinned in `.nvmrc`)
- **npm** `>= 11.0.0`
- **Git** `>= 2.x`
- **MongoDB Atlas** account (free/dev cluster in India `ap-south-1` — native replica set required for multi-document ACID transactions; Docker is **not** required for standard local dev)

```bash
node -v
npm -v      # Windows PowerShell: npm.cmd -v
git --version
```

### 2. Install Dependencies
```bash
# macOS / Linux
npm run install:all

# Windows PowerShell
npm.cmd run install:all
```

### 3. Copy Environment Templates
Never commit `.env` files — both `server/.env` and `client/.env` are gitignored.

```bash
# macOS / Linux (Bash / Zsh)
cp server/.env.example server/.env
cp client/.env.example client/.env
```

```powershell
# Windows PowerShell
Copy-Item server\.env.example server\.env
Copy-Item client\.env.example client\.env
```

### 4. Generate Distinct Secrets (Cross-Platform Node One-Liner)
Run this command once and paste the 5 printed 64-character hex values into `server/.env` (`JWT_FIRM_ACCESS_SECRET`, `JWT_FIRM_REFRESH_SECRET`, `JWT_PLATFORM_ACCESS_SECRET`, `JWT_PLATFORM_REFRESH_SECRET`, and `FIELD_ENCRYPTION_KEY`):

```bash
node -e "for (let i = 0; i < 5; i++) console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

All 4 JWT secrets **must** be mutually distinct; `server/src/config/env.ts` refuses to boot if any two match or contain placeholder text in `staging`/`production`.

### 5. Configure MongoDB Atlas (Primary Dev Database)
1. Create a MongoDB Atlas cluster in **`ap-south-1` (Mumbai, India)**.
2. Under **Network Access**, add your current IP address (avoid `0.0.0.0/0` outside temporary dev sandboxes).
3. Under **Database Access**, create a dedicated dev database user (URL-encode special characters like `@`, `#`, `$`, `%` in passwords).
4. Set `MONGODB_URI` in `server/.env` with an **explicit non-production database name** (for example `law_firm_erp_dev`):
   ```text
   MONGODB_URI=mongodb+srv://<username>:<password>@<cluster>.mongodb.net/law_firm_erp_dev?retryWrites=true&w=majority
   ```
5. Verify replica-set topology and run the real multi-document ACID commit + rollback probe (uses temporary `__tx_probe` and cleans up automatically):
   ```bash
   npm run db:verify-rs      # Windows PowerShell: npm.cmd run db:verify-rs
   ```

### 6. Start the Full Local Stack
Open two terminals at the repository root:

```bash
# Terminal 1 — Express API (http://127.0.0.1:5000)
npm run dev:server        # Windows PowerShell: npm.cmd run dev:server

# Terminal 2 — Vite React Client (http://localhost:5173)
npm run dev:client        # Windows PowerShell: npm.cmd run dev:client
```

Verify both apps are healthy:
- API liveness: `http://127.0.0.1:5000/api/v1/health/live` → HTTP `200` JSON `{ "success": true, "data": { "status": "ok", ... } }`
- Web UI: `http://localhost:5173` → renders the token-styled app card (`SCAFFOLDING · NON-PRODUCTION` badge controlled by `VITE_SHOW_PROTOTYPE_BANNER`)

*(On Windows, keep `server` and `client` in their own terminals and use `Ctrl+C` to stop them cleanly.)*

---

## Optional Docker Parity Services (`docker-compose.yml`)

> **Optional — Docker is NOT required for standard local development.** The default workflow uses **MongoDB Atlas + `STORAGE_PROVIDER=local` + `QUEUE_PROVIDER=inprocess`** with zero containers.

When you want staging-parity infrastructure locally (Docker Desktop / Engine required; no mail sandbox container is included per `OOS-07`):

```bash
# Start Redis + private MinIO bucket (law-firm-erp-dev, anonymous access disabled)
npm run services:up

# Offline/CI fallback ONLY: also start single-node local MongoDB (rs0)
npm run services:up:local-mongo
npm --prefix server run db:verify-rs -- --init-local

# Stop all optional services
npm run services:down
```

*(On Windows PowerShell, substitute `npm.cmd`.)*

Optional `server/.env` overrides when using the Docker parity profile:
- **MinIO (`parity`):** `STORAGE_PROVIDER=s3`, `S3_ENDPOINT=http://127.0.0.1:9000`, `S3_REGION=ap-south-1`, `S3_BUCKET=law-firm-erp-dev`, `S3_ACCESS_KEY_ID=<localdevminio>`, `S3_SECRET_ACCESS_KEY=<localdevminiopass>`, `S3_FORCE_PATH_STYLE=true`
- **Redis (`parity`):** `QUEUE_PROVIDER=redis`, `REDIS_URL=redis://127.0.0.1:6379`
- **Offline Mongo (`local-mongo`):** `MONGODB_URI=mongodb://127.0.0.1:27017/law_firm_erp_dev?replicaSet=rs0`

*(Override `MINIO_ROOT_USER` / `MINIO_ROOT_PASSWORD` via shell env if desired; never reuse local dev values in staging or production.)*

---

## Database Seeding, Dry-Run & Reset

The seed harness (`server/src/seeds/`) contains a **100% synthetic** 3-firm fixture pack (`SYNTHETIC_DEV_ONLY`: `FA`, `FB`, `FC`, overlapping `L-07` email/mobile across `FA`/`FB`, `sharingConsent: false` opt-out client, pre-filing & `isRestricted: true` cases).

```bash
# Preview registered seed modules and fixture counts offline (no DB required)
npm run seed:dry-run

# Apply seed idempotently inside a MongoDB ACID transaction
npm run seed:dev

# Reset synthetic dev seed data cleanly inside a transaction
npm run seed:reset
```

**Built-in safety rails (`server/src/seeds/guard.ts`):**
- Hard-blocks execution when `NODE_ENV` is `production` or `staging`.
- Hard-blocks any database name matching `prod`, `production`, or `live` even if `NODE_ENV` is misconfigured.
- Refuses placeholder URIs or URIs missing an explicit database name.
- Masks credentials (`***:***`) in all logs and error messages.

---

## Backup & Restore Runbook

### MongoDB Atlas (Staging & Production Baseline)
- **Automated Daily Snapshots & PITR:** Enable Atlas continuous cloud backups (baseline target: **daily automated backups, 30–90 day retention** + Point-in-Time Recovery in `ap-south-1`). **Note:** Exact production RPO, RTO, and restore-drill cadence remain under **`Decision Hold H-11`** pending infrastructure/client sign-off.
- **Restore Drill Rule:** **Never** test restores directly over a live production database — always restore into an isolated staging/restore-test cluster and run reconciliation + checksum verification before promotion.

### Logical CLI Backup & Restore (Dev / Staging / Pre-Migration)
Requires MongoDB Database Tools (`mongodump` / `mongorestore`). Keep archive files outside Git (e.g., an ignored local directory such as `tmp/backups/`):

```bash
# Export using MONGODB_URI from your environment (never inline plaintext passwords)
mongodump --uri="$MONGODB_URI" --gzip --archive=tmp/backups/dev-YYYYMMDD.archive.gz

# Restore safely into a SEPARATE restore-test database namespace (never overwrite prod)
mongorestore --uri="$RESTORE_MONGODB_URI" --gzip \
  --archive=tmp/backups/dev-YYYYMMDD.archive.gz \
  --nsFrom="law_firm_erp_dev.*" \
  --nsTo="law_firm_erp_restore_test.*" \
  --drop
```

*(On Windows PowerShell, reference env vars as `$env:MONGODB_URI` and `$env:RESTORE_MONGODB_URI`.)*

### Local Private File Storage Backup (Dev)
- Dev uploads written by `LocalPrivateStorageProvider` live in gitignored `server/storage/` (`LOCAL_STORAGE_DIR`). Copy/archive that folder alongside dev DB dumps if preserving test uploads.
- Staging/production documents live in private **AWS S3 / Cloudflare R2 / MinIO** buckets with object versioning and lifecycle policies (`ADR-007`).

---

## Testing, Coverage & Quality Gates

- **Offline Unit & Integration (`0` skipped):** `npm run test` executes Vitest + Supertest (`server/`) and Vitest + React Testing Library (`client/`) without requiring MongoDB or network access.
- **Coverage Reporting:** `npm run test:coverage` generates V8 coverage reports (`text`, `lcov`, `json-summary`) into gitignored `server/coverage/` and `client/coverage/` and enforces configured baseline thresholds.
- **Playwright E2E:** `npm run test:e2e` runs headless Chromium tests (`client/tests/e2e/`) against the built `client/` preview (`npm run build:client` first). One-time browser setup: `npx --prefix client playwright install chromium` *(use `npx.cmd` on Windows PowerShell)*.
- **Reusable Server Test Helpers (`server/tests/helpers/`):** `clock.ts` (`Asia/Kolkata` date-only & FY clock freezing), `factories.ts` (deterministic `SYNTHETIC_TEST_ONLY` fixtures & unified actor invariants), and `testDb.ts` (isolated `erp_test_*` replica-set DB wrapper with `prod`/`live` safety blocks and drop guard).
- **CI Gate Policy:** See [.github/CONTRIBUTING.md](./.github/CONTRIBUTING.md) Section 5 for the zero-flaky, zero-skipped-critical, and 8-check required CI contract wired in `P010.1`.

---

## Complete Root Commands Reference

*(All 42 scripts in root `package.json`; use `npm.cmd` on Windows PowerShell.)*

| Command | Action |
|---|---|
| `npm run install:all` | Install dependencies inside `server/` and `client/` |
| `npm run install:server` | Install dependencies inside `server/` |
| `npm run install:client` | Install dependencies inside `client/` |
| `npm run dev:server` | Start Express API dev server (`tsx watch src/server.ts`) |
| `npm run dev:client` | Start Vite React dev server |
| `npm run build` | Build `server/` (`tsc && tsc-alias`) and `client/` (`tsc --noEmit && vite build`) |
| `npm run build:server` | Build `server/` only |
| `npm run build:client` | Build `client/` only |
| `npm run typecheck` | Run strict TypeScript typecheck (`src/` + `tsconfig.test.json`) across `server/` and `client/` |
| `npm run typecheck:server` | Typecheck `server/` only |
| `npm run typecheck:client` | Typecheck `client/` only |
| `npm run lint` | Run ESLint 9 (`--max-warnings=0`) across `server/` and `client/` |
| `npm run lint:server` | Lint `server/` only |
| `npm run lint:client` | Lint `client/` only |
| `npm run lint:fix` | Auto-fix ESLint issues across `server/` and `client/` |
| `npm run lint:fix:server` | Auto-fix ESLint issues in `server/` only |
| `npm run lint:fix:client` | Auto-fix ESLint issues in `client/` only |
| `npm run format` | Format source, test, and config files with Prettier |
| `npm run format:check` | Verify Prettier formatting without modifying files |
| `npm run audit` | Run `npm audit --audit-level=high` across root, `server/`, and `client/` |
| `npm run audit:root` | Security audit for root `devDependencies` |
| `npm run audit:server` | Security audit for `server/` |
| `npm run audit:client` | Security audit for `client/` |
| `npm run prepare` | Install Husky Git hooks (`npm install` lifecycle script) |
| `npm run test` | Run offline Vitest suites across `server/` and `client/` (`0` skipped) |
| `npm run test:server` | Run `server/` Vitest unit & Supertest suites |
| `npm run test:client` | Run `client/` Vitest & RTL unit suites |
| `npm run test:coverage` | Run V8 coverage checks across `server/` and `client/` |
| `npm run test:coverage:server` | Run `server/` Vitest V8 coverage |
| `npm run test:coverage:client` | Run `client/` Vitest V8 coverage |
| `npm run test:e2e` | Run Playwright Chromium E2E suite against built `client/` preview |
| `npm run services:up` | Start optional Docker `parity` profile (`redis`, `minio`, `minio-init`) |
| `npm run services:up:local-mongo` | Start `parity` + offline `local-mongo` (`rs0`) profile |
| `npm run services:down` | Stop all optional Docker Compose services |
| `npm run db:verify-rs` | Verify replica-set topology & ACID commit/rollback probe |
| `npm run db:migrate:dry-run` | Preview pending migrations, `$jsonSchema` validators & indexes offline (no DB writes) |
| `npm run db:migrate:status` | Check applied vs. pending migrations in `_schema_migrations` |
| `npm run db:migrate` | Apply pending migrations idempotently with checksum verification |
| `npm run test:db` | Run live replica-set DB integration suite (`server/tests/db/`, fails fast if URI missing) |
| `npm run seed:dry-run` | Preview synthetic seed modules & counts without connecting to DB |
| `npm run seed:dev` | Run idempotent transaction-backed synthetic dev seed |
| `npm run seed:reset` | Reset synthetic dev seed data inside a transaction |

---

## Cross-Platform Troubleshooting

| Symptom | Likely Cause | Fix |
|---|---|---|
| PowerShell: `npm.ps1 cannot be loaded because running scripts is disabled` | Windows PowerShell `ExecutionPolicy` blocks `npm.ps1` | Use `npm.cmd` (recommended), or run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` |
| Server exits `1` with `EnvValidationError` on boot | Missing required var, reused value across the 4 JWT secrets, invalid boolean (e.g., `yes` instead of `true`/`false`), `COOKIE_SECURE=false` in staging/prod, or `STORAGE_PROVIDER=s3` missing S3/R2 fields | Check field list in stderr (values are never echoed); fix `server/.env` against `server/.env.example`, supply `S3_BUCKET`/`S3_ACCESS_KEY_ID`/`S3_SECRET_ACCESS_KEY` when using S3/R2, and regenerate distinct 64-hex secrets |
| Client throws `FORBIDDEN_CLIENT_ENV_KEY_PATTERN` / prod prototype banner error | A secret-like key (`SECRET`/`PASSWORD`/`PRIVATE_KEY`/`MONGODB_URI`/`REDIS_URL`/`ACCESS_KEY`/`TOKEN_HASH`) was given a `VITE_` prefix, or `VITE_SHOW_PROTOTYPE_BANNER=true` in `production` | Remove secret keys from `client/.env` (keep all secrets strictly inside `server/.env`), and set `VITE_SHOW_PROTOTYPE_BANNER=false` for `production` builds |
| `MongoServerSelectionError` / Atlas connection timeout | IP not on Atlas allowlist, unencoded special chars (`@`, `#`, `$`, `%`) in password, or malformed `mongodb+srv://` URI | Add your IP in Atlas **Network Access**, URL-encode password characters, verify `MONGODB_URI`, and re-run `db:verify-rs` |
| `Transaction numbers are only allowed on a replica set member` | Connected to a standalone MongoDB node instead of a replica set | Use MongoDB Atlas (native replica set), or start `services:up:local-mongo` and run `npm --prefix server run db:verify-rs -- --init-local` |
| `Seed runner failed` / `SAFETY BLOCK: ... prod/production/live` | `NODE_ENV` is `production`/`staging` or DB name contains `prod`/`production`/`live` | Set `NODE_ENV=development` and point `MONGODB_URI` to an isolated dev DB such as `law_firm_erp_dev` |
| Port `5000` or `5173` already in use | Previous dev server still running | **Windows:** `netstat -ano \| findstr :5000` then `taskkill /PID <pid> /F` · **macOS/Linux:** `lsof -i :5000` then `kill -9 <pid>` |
| `ERR_MODULE_NOT_FOUND` running `node server/dist/server.js` | Stale build or missing `.js` extension on ESM import | Run `npm run build:server` (`tsc && tsc-alias`) and ensure local TypeScript imports end in `.js` |

---

## Documentation Index

### Engineering Specifications & Governance (`docs/`)
- [01-project-baseline.md](file:///c:/Users/inoce/Desktop/new%20project/docs/01-project-baseline.md) — Source manifest, precedence (`RC-01`–`RC-09`), `L-01`–`L-12`, `C22-01`–`C22-06`, Decision Holds & Out-of-Scope guardrails
- [02-requirement-traceability-matrix.md](file:///c:/Users/inoce/Desktop/new%20project/docs/02-requirement-traceability-matrix.md) — 82 Requirement IDs (`14` domains), 46-collection map (+`tax_rate_masters`, +`financial_periods`), schema drift reconciliations & gate matrices
- [03-business-processes-and-state-machines.md](file:///c:/Users/inoce/Desktop/new%20project/docs/03-business-processes-and-state-machines.md) — Client-to-cash & counsel chains, canonical 12-value `linkType`, 9 state machines & 7-path concurrency matrix
- [04-personas-access-matrix-and-journeys.md](file:///c:/Users/inoce/Desktop/new%20project/docs/04-personas-access-matrix-and-journeys.md) — 4 panel personas (`10/8/7` KPIs + opt-in SA summary), 16×6 RBAC truth table (`80` Toggle / `16` N/A), 9-step engine & 20 tests
- [05-information-architecture-and-ui-spec.md](file:///c:/Users/inoce/Desktop/new%20project/docs/05-information-architecture-and-ui-spec.md) — 8 palette tokens, contrast rules, 49 routes, 12 core screen specs, 6 UI states, responsive breakpoints & `DEMO 0` script
- [06-solution-architecture-and-adrs.md](file:///c:/Users/inoce/Desktop/new%20project/docs/06-solution-architecture-and-adrs.md) — Frozen stack (`v1.2`), clean `client/` + `server/` MVC tree, REST `/api/v1` contract, 10 ADRs & synced `.env` contracts
- [phase-tracker.md](file:///c:/Users/inoce/Desktop/new%20project/docs/phase-tracker.md) — Master 100-phase governance tracker (`P001`–`P100`)

### Governance, Preview & Contributing
- [AGENTS.md](file:///c:/Users/inoce/Desktop/new%20project/AGENTS.md) — Mandatory pre-phase read rule, precedence, and 8 locked Pre-P012 guardrails
- [CONTRIBUTING.md](file:///c:/Users/inoce/Desktop/new%20project/.github/CONTRIBUTING.md) — Branching, exact GitHub Branch Protection checklist (`Quality & Build`, `E2E (Chromium)`), 4-environment separation matrix, testing/CI policy, and preview smoke-test procedure
- [render.yaml](file:///c:/Users/inoce/Desktop/new%20project/render.yaml) — Declarative non-production preview blueprint (`sync: false` placeholders only; no live cloud service deployed until connected manually)

### Authoritative Source PDFs *(Immutable — Do Not Modify)*
- `docs/Multi_Firm_Law_Firm_Complete_Project_SRS_Master_Handover_v1.0.pdf` (Business & Functional Authority)
- `docs/Multi_Firm_Law_Firm_MongoDB_Database_Design_ERD_v1.0.pdf` (44-Collection Data & Schema Contract)
- `docs/Multi_Firm_Law_Firm_Management_System_MERN_Development_Roadmap_v1.0.pdf` (100-Phase Execution Contract)
- `docs/System_UI_Color_Palette.pdf` (Visual Design & Accessibility Tokens)

---

## Non-Negotiable Engineering & Security Guardrails

- **Tenant Isolation by Construction:** Every private query, write, aggregate, export, worker job, and file download derives `firmId` strictly from the verified server-side session — never from client payloads (`ADR-002`).
- **No Multi-Firm Switcher:** Separate login account per firm (`Firm Code + Email/Mobile + Password`). Header renders a static **Firm Name / Firm Code Badge** (`RC-08`, `L-07`).
- **Exact Money Math:** All currency, tax, TDS, percentage, and multiplier values use **`Decimal128` + `decimal.js`** — zero JS `Number`/`double` arithmetic (`ADR-004`).
- **Immutable Financial History:** Never edit or hard-delete finalized invoices, posted receipts/payouts, or posted journals; use linked credit notes, cancellations, refunds, reversals, or approved adjustments.
- **RBAC & Field Redaction:** Canonical `16×6` matrix + single Role Template + user overrides + active `project_assignments` + server-side sensitive-field redaction (never UI-only hiding). Staff `PAYMENT_PAY` is hard-blocked (`RBAC-005`).
- **UI Palette Fidelity:** Strictly apply `System_UI_Color_Palette.pdf` tokens (`#172536`, `#24364A`, `#F5F3EE`, `#FFFFFF`, `#B5975A` `≤5%` accent with `#172536` text, `#8995A2`, `#65717F`, `#E4E7E9`).
- **Out-of-Scope Guardrails (`OOS-01`–`OOS-19`):** No external client/counsel portal, Calendar UI/sync, Task Assignment module, eCourts API, Payment Gateway, bulk CSV user import UI, Email/SMS/WhatsApp reminders, Hindi UI, cheque bounce flow, manual Opening Balance table, multiple bank accounts, non-project overhead expenses, Client Billing Rate Card, advance/unallocated payments, Ageing Analysis, or IP/device tracking.
