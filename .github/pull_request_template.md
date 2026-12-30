## 1. Phase / Sub-phase & Traceability

- **Phase / Sub-phase ID:** `PXXX.Y`
- **Linked Requirement ID(s):** <!-- e.g., TEN-01, AUTH-02, BILL-04 (from docs/02) -->
- **Affected Collections (46-collection baseline) / Endpoints:** <!-- e.g., #45 tax_rate_masters, POST /api/v1/invoices -->
- **Decision Hold(s) Touched:** <!-- e.g., H-01, D-02, or None -->

## 2. Summary of Changes

- <!-- Concise bullet list of what changed and why -->

**Migration / Index / Rollback Note:** <!-- N/A or exact index/migration version & rollback plan -->

## 3. Mandatory Security, Data & Architecture Guardrails (`AGENTS.md` + DoD)

- [ ] Strictly bounded to the assigned sub-phase (no unrelated refactor, no `OOS-01`–`OOS-19` scope creep).
- [ ] Clean `client/` + `server/` MVC structure preserved (no cross-app imports, controllers stay thin, no `apps/`/`packages/` bloat).
- [ ] **Tenant Isolation:** Every private DB query/write uses server-derived `session.firmId`; zero trust in client-supplied `firmId` / `createdBy` / `approvedBy`.
- [ ] **RBAC & Redaction:** Canonical `16×6` module/action permissions, assigned-project scope, and server-side sensitive field redaction enforced on API & exports (not UI-only).
- [ ] **Money & Accounting** *(if touched)*: Uses `Decimal128` + `decimal.js` (`server/src/utils/money.ts`), zero JS float math, ACID transactions, idempotency key, immutable posted records.
- [ ] **Date-Only vs. Timestamp Contract** *(if touched)*: Business date-only fields follow zero-timezone-shift contract (`Asia/Kolkata`); time-of-day uses `"HH:mm"`; audit timestamps in UTC.
- [ ] **Privacy & Shared Directory** *(if touched)*: Respects `sharingConsent` opt-out snapshot preservation rule, `case_search_aliases` / `isRestricted` first-stage `$match`, zero IP/device in business audit logs (`OOS-16`), zero secrets in logs.
- [ ] **UI Design System** *(if touched)*: Uses `client/src/styles/tokens.css` semantic tokens (`System_UI_Color_Palette`), static Firm Badge (`RC-08`), loading/empty/error/403 states, WCAG AA contrast.

## 4. Verification Evidence *(Never check without actually running)*

- [ ] `npm.cmd run typecheck` passed
- [ ] `npm.cmd run lint` passed *(once enabled in `P009`)*
- [ ] `npm.cmd run test` passed *(unit + integration + 2-firm negative security tests where applicable)*
- [ ] `npm.cmd run build` passed
- [ ] `docs/phase-tracker.md` updated with verification evidence
