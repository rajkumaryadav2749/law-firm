---
name: Sub-phase Task
description: Track a single scoped sub-phase deliverable from the 100-phase / 400-sub-phase roadmap
title: "[PXXX.Y] "
labels: ["sub-phase"]
---

## Traceability
- **Phase / Sub-phase ID:** `PXXX.Y`
- **Milestone:** <!-- M0–M10 -->
- **Dependencies:** <!-- e.g., P011, P012 -->
- **Linked Requirement ID(s):** <!-- from docs/02-requirement-traceability-matrix.md -->

## Mandatory Pre-Phase Read Checklist
- [ ] Read `AGENTS.md`
- [ ] Read this phase's row and `Notes` column in `docs/phase-tracker.md`
- [ ] Read relevant sections of `docs/01-project-baseline.md`, `docs/02-requirement-traceability-matrix.md`, and `docs/06-solution-architecture-and-adrs.md`
- [ ] Checked `docs/03`, `docs/04`, `docs/05` if touching workflows, RBAC, or UI

## Scope Boundary
- **In Scope:**
  -
- **Explicitly Out of Scope (incl. `OOS-01`–`OOS-19`):**
  -

## Collections, Indexes & Decision Holds
- **Affected Collections (46-collection baseline):** <!-- e.g., #18 projects, #19 project_clients -->
- **Indexes / Constraints / Transactions:** <!-- e.g., partial unique index, ACID tx, idempotency -->
- **Decision Hold Check:** <!-- e.g., D-01, D-02, H-04, H-05, or None -->

## Acceptance Criteria & Required Automated Tests
- [ ] Functional acceptance criteria met
- [ ] Unit / integration tests added for every schema invariant, index, and accounting/date rule touched
- [ ] Negative security / 2-firm tenant isolation / RBAC tests added (where applicable)
- [ ] `npm.cmd run typecheck`, `lint` (`P009`+), `test` (`P009`+), and `build` pass
- [ ] `docs/phase-tracker.md` updated with evidence
