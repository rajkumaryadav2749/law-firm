---
name: Bug Report
description: Report a defect, security/tenant issue, accounting discrepancy, or UI regression
title: "[BUG] "
labels: ["bug", "triage"]
---

## Severity
<!-- Select exactly one -->
- [ ] `P0` — Security / Tenant Isolation / Financial Integrity Blocker
- [ ] `P1` — Critical workflow broken
- [ ] `P2` — High functional defect
- [ ] `P3` — Medium / Low issue or polish

## Context
- **Panel & Actor:** <!-- Super Admin | Firm Admin | User | Staff -->
- **Affected Phase / Canonical Module:** <!-- e.g., P060 / CLIENT_BILLING (16-module code from docs/04) -->
- **Environment:** <!-- local | development | staging | production -->
- **Request / Correlation ID (`X-Request-Id`):** <!-- paste value if available; NEVER paste secrets, tokens, or real client data -->

## Steps to Reproduce
1.
2.
3.

## Expected vs. Actual Behavior
- **Expected:**
- **Actual:**

## Tenant Isolation & Financial Impact Check
- [ ] Confirmed whether this affects cross-firm isolation (`firmId` boundary), `sharingConsent`, or `isRestricted` visibility.
- [ ] Confirmed whether this affects `Decimal128` calculations, GST/RCM/`roundOff`, TDS, payouts, journals, or P&L.
- [ ] No passwords, tokens, PAN/GSTIN, bank numbers, or real client records included above.
