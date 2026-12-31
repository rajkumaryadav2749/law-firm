# Codebase Map — Multi-Firm Law Firm Management System & Legal Accounting ERP

> **Last Updated:** `2026-12-30`  
> **Latest Git Commit:** `2f2338a` on `main` (prior commits: `e17451f`, `b1cfc9d`)  
> **Uncommitted Work:** `P014` / `014.1` (`In Review` — tenant context & anti-spoofing isolation middleware)  
> **Active Milestone / Phase:** `M2` · `P014` (`014.1` `In Review`; `014.2`–`014.4` `Not Started`)  
> **Layout Lock (`RC-09`):** Clean `client/` + `server/` MVC MERN (no `apps/`, `packages/`, or `scripts/`).

---

## 1. Top-Level Structure

- **Root configs & docs:** `.editorconfig`, `.gitignore`, `.nvmrc` (`26`), `.prettierignore`, `.prettierrc.json`, `AGENTS.md`, `README.md`, `docker-compose.yml` (optional parity/fallback), `render.yaml` (preview blueprint), `package.json` (`42` root scripts), `package-lock.json`
- **Tooling / Governance:** `.husky/` (pre-commit hooks), `.github/` (`CODEOWNERS`, `CONTRIBUTING.md`, `pull_request_template.md`, `ISSUE_TEMPLATE/{bug_report.md,config.yml,subphase_task.md}`, `workflows/ci.yml`)
- **Documentation (`docs/`):** 4 untouched source PDFs (`SRS`, `ERD`, `Roadmap`, `System_UI_Color_Palette` `v1.0`) + `01`–`06` Markdown specs + `phase-tracker.md` + `AI_Workflow_Rules_And_Memory_Lock_Note.md` + `CODEBASE_MAP.md`
- **Applications:** `server/` (Node 26 ESM `NodeNext`, Express 5, TS strict, Mongoose), `client/` (React 19, Vite, TS strict, Tailwind CSS, `shadcn/ui` primitives mapped to 8 palette tokens)

---

## 2. Backend Inventory (`server/src/`)

| Layer / Folder | Files Present | Responsibility |
|---|---|---|
| Entry | `app.ts`, `server.ts` | Pure `createApp(options?)` (Supertest-friendly) & HTTP/DB lifecycle bootstrap |
| `config/` | `db.ts`, `env.ts`, `logger.ts`, `openapi.ts`, `queue.ts`, `storage.ts` | Mongoose lifecycle + `withDbTransaction`, Zod env validation, `pino` + redaction, OpenAPI 3.1 builder, `InProcessJobQueue`, `LocalPrivateStorageProvider` |
| `constants/` | `collections.ts`, `enums.ts`, `errorCodes.ts` | 46-collection registry (`16` `Decimal128`, `26` ACID), canonical enums, 18 canonical API error codes |
| `models/platform/` | `platformFirm.model.ts`, `platformAdmin.model.ts` | Platform firm registry & Super Admin identity (no `firmId` on `platform_admins`) |
| `models/access/` | `user.model.ts` | Firm user identity (`L-07` firm-wise unique email/mobile) |
| `models/documents-audit/` | `loginSession.model.ts` | Unified `login_sessions` (`platformAdmin \| firmUser`, zero IP/device per `OOS-16`) |
| `models/validators/` | `collectionValidators.ts` | MongoDB native `$jsonSchema` validators & unique/partial indexes |
| `models/migrations/` | `001-foundation-validators-and-indexes.ts`, `index.ts`, `migrate.ts`, `migrationRunner.ts` | Idempotent migration runner & CLI (`dry-run`, `status`, `migrate`) |
| `middlewares/` | `authenticate.ts`, `csrf.ts`, `errorHandler.ts`, `rateLimit.ts`, `requestContext.ts`, `tenantContext.ts`*, `validateRequest.ts` | Dual-issuer Bearer auth, Double-Submit CSRF + Origin, central error envelope, rate limits, request/correlation IDs, `014.1` anti-spoofing/tenant context, Zod request validation |
| `routes/` | `index.ts`, `health.routes.ts`, `auth.routes.ts` | Versioned `/api/v1` router (OpenAPI fail-closed; auth mounted when `options.auth` supplied) |
| `controllers/` | `health.controller.ts`, `auth.controller.ts` | Liveness/readiness & 11 auth endpoints |
| `services/` | `authCredentials.service.ts`, `authSession.service.ts` | Credential verify + lockout, `AuthTokenDeliveryPort`, rotating sessions/reuse detection/cap |
| `validations/` | `common.validation.ts`, `auth.validation.ts` | Shared Zod primitives & auth request schemas |
| `utils/` | `apiResponse.ts`, `appError.ts`, `authCookies.ts`, `dateOnly.ts`, `gracefulShutdown.ts`, `identity.ts`, `jwt.ts`, `logRedaction.ts`, `money.ts`, `mongooseConventions.ts`, `password.ts`, `queryControls.ts`, `tenantContext.ts`* | Envelope, `AppError`, cookie policy, `Asia/Kolkata` date-only helpers, shutdown, identity normalization, dual-issuer JWT, redaction, `Decimal128`/`decimal.js`, schema helpers, `bcryptjs` cost-12, pagination/sort allow-lists, `AsyncLocalStorage` context |
| `seeds/` | `demo-pack.fixture.ts`, `guard.ts`, `seed.ts`, `verify-replica-set.ts` | Production-blocking seed guard, local seed harness & Atlas replica-set/ACID verifier |
| `types/` | `express.d.ts`* | Express request augmentation (`requestId`, auth principal, `tenant?`, `platformContext?`) |
| Placeholders | `jobs/.gitkeep`, `repositories/.gitkeep` | Reserved for async workers & `014.2` tenant-scoped repositories |

*\* Modified or added in uncommitted `P014` / `014.1`.*

### Mounted `/api/v1/*` Routes (`14` total)

| Method | Path | Gate / Auth | Controller Handler |
|---|---|---|---|
| `GET` | `/api/v1/health/live` | Public | `health.controller.getLiveness` |
| `GET` | `/api/v1/health/ready` | Public | `health.controller.createReadinessHandler` |
| `GET` | `/api/v1/openapi.json` | Gated (`ENABLE_OPENAPI_DOCS=true`) | Inline in `routes/index.ts` |
| `POST` | `/api/v1/auth/firm/login` | Rate limit + Zod | `auth.controller.firmLogin` |
| `POST` | `/api/v1/auth/platform/login` | Rate limit + Zod | `auth.controller.platformLogin` |
| `POST` | `/api/v1/auth/firm/refresh` | Rate limit + CSRF | `auth.controller.firmRefresh` |
| `POST` | `/api/v1/auth/platform/refresh` | Rate limit + CSRF | `auth.controller.platformRefresh` |
| `POST` | `/api/v1/auth/firm/logout` | CSRF | `auth.controller.firmLogout` |
| `POST` | `/api/v1/auth/platform/logout` | CSRF | `auth.controller.platformLogout` |
| `GET` | `/api/v1/auth/me` | `authenticateAny` | `auth.controller.getMe` |
| `POST` | `/api/v1/auth/password-reset/request` | Rate limit + Zod | `auth.controller.requestPasswordReset` |
| `POST` | `/api/v1/auth/password-reset/confirm` | Rate limit + Zod | `auth.controller.confirmPasswordReset` |
| `POST` | `/api/v1/auth/invite/accept` | Rate limit + Zod | `auth.controller.acceptInvite` |
| `POST` | `/api/v1/auth/change-password` | `authenticateAny` + CSRF + Zod | `auth.controller.changePassword` |

---

## 3. Frontend Inventory (`client/src/`)

| Layer / Folder | Files Present | Responsibility |
|---|---|---|
| Entry | `main.tsx`, `App.tsx` | React 19 mount & router/shell entry |
| `config/` | `env.ts`, `panels.ts` | Zod-validated `VITE_*` env & 4-panel mock navigation (`DEMO 1`) |
| `styles/` | `tokens.css`, `index.css` | 8 locked `System_UI_Color_Palette` CSS tokens & Tailwind base |
| `components/ui/` | `badge.tsx`, `button.tsx`, `card.tsx`, `input.tsx`, `label.tsx` | Minimal palette-mapped UI primitives |
| `layouts/` | `AuthLayout.tsx`, `ShellLayout.tsx` | Split auth layout & 4-panel shell (`authenticated` + `prototype` modes; static Firm Badge `RC-08`) |
| `store/` | `authStore.ts`, `uiStore.ts` | Memory-only auth state (zero web-storage tokens) & ephemeral UI state |
| `lib/` | `apiClient.ts` | Axios client: Bearer header, CSRF double-submit & single-flight `401` refresh |
| `features/auth/` | `authApi.ts`, `authSchemas.ts`, `pages/{FirmLogin,PlatformLogin,ForgotPassword,ResetPassword,AcceptInvite,SessionExpired,AccountDisabled,Unauthorized}Page.tsx` | Typed auth API, Zod form schemas (`sanitizeRedirectPath`), 8 auth/status pages |
| `routes/` | `AppRoutes.tsx`, `ProtectedRoute.tsx` | Role-gated routing + prototype gate |
| Placeholders | `assets/`, `components/`, `context/`, `hooks/`, `layouts/`, `pages/`, `routes/`, `services/`, `types/`, `utils/` (`.gitkeep`) | Reserved for upcoming modules |

### Mounted Client Routes (`AppRoutes.tsx`)
- **Public auth / error (`8`):** `/login`, `/platform/login`, `/forgot-password`, `/reset-password`, `/accept-invite`, `/session-expired`, `/account-disabled`, `/unauthorized`
- **Protected (`2`):** `/firm/*` (`firmUser`), `/platform/*` (`platformAdmin`)
- **Gated prototype (`1`):** `/prototype` (renders `ShellLayout` only when `VITE_SHOW_PROTOTYPE_BANNER=true`, else redirects to `/login`)
- **Fallback:** `/` and `*` redirect via `HomeRedirect` (`/platform`, `/firm`, or `/login`)

---

## 4. Testing, Quality & Root Commands

| Suite / Directory | Count | Scope |
|---|---|---|
| `server/tests/unit/` | `32` files | Offline unit tests (config, money, dateOnly, auth, CSRF, JWT, sessions, tenantContext*, validators, migrations, etc.) |
| `server/tests/integration/` | `4` files | Supertest offline API tests (`apiFoundation`, `auth`, `health`, `tenantContext`*) |
| `server/tests/db/` | `1` file | Live replica-set suite (`p012.db.test.ts` — excluded from offline `test`) |
| `server/tests/helpers/` | `3` files | `clock.ts`, `factories.ts`, `testDb.ts` |
| `client/tests/unit/` | `4` files | `App.test.tsx`, `apiClient.test.ts`, `authPages.test.tsx`, `env.test.ts` |
| `client/tests/e2e/` | `1` file | Playwright smoke (`smoke.spec.ts`) |

**Key root commands (Windows PowerShell: use `npm.cmd`):**
- `npm.cmd run lint` · `npm.cmd run format:check` · `npm.cmd run typecheck` · `npm.cmd run audit`
- `npm.cmd run test` · `npm.cmd run test:coverage` · `npm.cmd run test:e2e` · `npm.cmd run build`
- `npm.cmd run db:verify-rs` · `npm.cmd run db:migrate:dry-run` · `npm.cmd run db:migrate:status` · `npm.cmd run db:migrate` · `npm.cmd run test:db`
- `npm.cmd run seed:dry-run` · `npm.cmd run seed:dev` · `npm.cmd run seed:reset` · `npm.cmd run services:up` · `npm.cmd run services:down`

---

## 5. Active Operational Notes & Watchpoints

- **Live DB pending env:** `server/.env` and `client/.env` do **not** exist (`False`). `db:verify-rs`, `test:db`, `seed:dev`, and `seed:reset` await a MongoDB Atlas replica-set URI.
- **`users.normalizedEmail` validator vs model (pre-`P016`):** Verify `collectionValidators.ts` allows nullable `normalizedEmail` for mobile-only users (aligned with `user.model.ts`) via a follow-up migration before `P016`.
- **`expenses.expenseAmount` validator boundary:** Confirm `{ bsonType: 'decimal', minimum: 0.01 }` accepts `Decimal128('0.01')` vs IEEE 754 `double` `0.01` when live MongoDB `test:db` runs.
- **Route prefix note:** `docs/05` uses `/app/*` in early IA specs while `013.4` mounts the authenticated firm workspace at `/firm/*` (keep consistent when wiring feature pages).
- **Zero web-storage auth:** `authStore.ts` keeps access tokens strictly in memory; refresh cookies are `HttpOnly` + CSRF-protected (`COOKIE_SAMESITE`).
