# Source-agnostic architecture: research-only implementation tracker

Audited base: `5f5a99e63cda15cc561ac0bd8e5b0cd83f7f03ab`. Candidate date
2026-12-31. This public development tracker contains verified implementation
evidence and limitations, not private security audit details. The candidate is
experimental, not suitable for operational aviation, flight planning,
authorization, navigation, aircraft control, or compliance claims.

## Implemented scope

| Phase | Status | Evidence and limitations |
|---|---|---|
| SA01 Architecture audit | Partial | Existing dependencies examined; legacy compatibility and domain acceptance remain unverified. |
| SA02 Canonical contracts | Verified research subset | Versioned metadata v1 and v2, explicit timestamp origin, null for unknown, canonical bytes and typed failures. No domain calculations. |
| SA03 Offline core | Verified research subset | Immutable deterministic archival inventory, bounded inputs, exact duplication only, refusal of conflicting identity or mixed observation modes. |
| SA04 Capability contracts | Verified research subset | Strict versioned archival-metadata manifest, explicit mode claims; no external provider or live domain adapters. |
| SA05 Provider SDK and registry | Verified research subset | Trusted local explicit registration and revocation, source/version binding, independent installed package example with two synthetic producers. |
| SA06–SA16 | Not started | Legacy providers, ingestion, normalization, source reconciliation, operational data quality, fleet, APIs, live protocol integration, policy, deployment and historical domain replay are not verified. |
| SA17 Trust boundaries | Partial | Generic authentication and containment checks only. Operational authorization and underlying domain ownership remain unverified. |
| SA18 Observability | Not started | No domain decision or source-health evidence claim. |
| SA19 Adversarial tests | Verified research subset | Local metadata and registry tests; generic release-gate checks. Full operational conformance remains blocked. |
| SA20 Performance and reliability | Not started | No operational benchmark claim. |
| SA21 Independent integration | Partial | Two synthetic archival metadata examples only; not independent fleet or live provider proof. |
| SA22 Developer experience | Partial | Research README, schema references, ADRs and reproducible tests. Public package release not authorized. |
| SA23 Migration and release | Blocked | No live deployment or full-release verification. |

## Verified candidate checks (local)

- Clean locked install of 128 existing dependency packages from populated
  offline cache. Builds of original backend source and research package passed.
- 22/22 named research tests, 22/22 v1 and 12/12 v2 independent structural/runtime
  checks passed. The cross-validator distinguishes structural and extra runtime
  semantics.
- Independent local packaging/import check passed, with two synthetic producers.
  Their reproducible inventory digest:
  `cbfb94c9c82d4019ca4a7f6244833801937a6f01ad4be878c03addfe2894a28c`.
- 44/44 auth, request boundary, restricted role and disabled-legacy-route checks
  against isolated PostgreSQL 17.12 passed. Five startup configuration checks
  passed. No production TLS connection or operational domain execution performed.
- No additional dependencies, live provider requests, or external credentials.
  No hosted CI assurance from local results alone.

Reproduction for the offline tests:

```sh
(cd backend && npm ci --ignore-scripts --no-audit --no-fund && npm run build)
(cd research && npm test)
python research/test/structural-conformance.py
python research/test/v2-conformance.py
bash research/test/package-smoke.sh
(cd backend && node audit/research-startup-guard.mjs)
```

The Python checks need Python 3 with jsonschema 4.26.0. The separate generic
release-gate test requires explicitly opted-in, disposable loopback PostgreSQL.
Its source is `backend/audit/research-auth-gate.mjs`. Never run a migration
against an arbitrary database. Existing credentials must not be migrated or
exposed without a reviewed plan.

## Files and decisions

- `research/`: package manifest, TypeScript contracts and public entry point,
  structural schemas, deterministic snapshot, trusted-local provider registry,
  tests, examples and usage instructions.
- `backend/src/{app,index}.ts`, `backend/src/config/db.ts`,
  `backend/src/middleware/auth.ts`, `backend/src/routes/scanRoutes.ts`:
  explicit generic validation/authentication, connection bounds and release
  refusal. Legacy route names remain but cannot execute operational handlers.
- `backend/migrations/` and `backend/audit/research-*.mjs`: fresh-schema
  credential migration candidate and generic reproducibility checks.
- README and ADRs: accurate scope, migration limitations and known risks.
  Historical analysis source remains unverified and unavailable.

No production designation, license grant or data redistribution permission
is implied. Full domain contracts, authoritative schema, provider rights,
source provenance, scientific and authorization verification, dependency
security review, licensing and operational deployment remain release gates.
