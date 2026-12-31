# ADR 0002 — Explicit time provenance, offline snapshots, local provider registry and legacy release gate

**Status:** local candidate, 2026-12-31. Owner approved SA02–SA05 research work and generic blocker remediation. No remote deployment, publication or release.

## Research contract

v1 remains readable; v2 requires a declared timestamp origin. A provider can
assign a timestamp without having evidence of original observation time.
Therefore provider-assigned time never fills observedAt. Unknown origin has
both null. Source-observed is itself a claim, not independent trust evidence.
Canonical hashes bind source/version/external ID and the entire record. No
automatic v1 upgrade. Separate structural schemas and runtime semantic checks.

## Offline core and provider SDK

A deterministic immutable metadata snapshot does not import any legacy
analysis, geometric calculation, live clock, server, database or external
service. Exact repetitions deduplicate; conflicting same-identity submissions
fail atomically. Multiple source records remain separate. An explicit trusted
local registry has bounded manifest and inventory limits, version/capability
declarations, source-bound submission and revocable in-process handles. It
doesn't execute provider code, load plugins, connect to providers or interpret
metadata as a command. Live providers, network authentication, operational
data formats and full domain analysis are not implemented or verified.

## Generic legacy failures and containment

The historical documented schema did not establish current legacy compatibility. Rather than guess domain semantics, keep the
operational routes disabled. The new additive migration creates a hashed-key
authority table only in a fresh schema. It refuses to replace a pre-existing
table. An operator must provision a separate read-only runtime role and use
separate administration privileges for credentials. Existing plaintext or
other-format keys must not be copied blindly; there is no plaintext fallback
or automatic legacy migration. This is a breaking credential storage change,
intentionally not activated remotely.

Authentication rejects malformed/duplicate credentials, unknown and revoked
credentials, and returns generic 503 on database failure. PostgreSQL pool
connection, statement and query time are bounded. Production TLS verification
is required; URL TLS overrides rejected. No TLS deployment was verified.
JSON request parsing is bounded and malformed/oversized requests receive
structured errors. No raw driver error details are returned.

The actual entry point is loopback-only and health explicitly reports
legacy-disabled. Authorized requests to every legacy operational route receive
503 LEGACY_UNVERIFIED; no domain controller is invoked. This prevents legacy operational access while the underlying domain
ownership logic remains unverified. No route-enabling
toggle is provided. Existing calculation implementation remains unchanged and
undemonstrated. No factual claim of operational validity or flight authority.

## Rollback and compatibility

The new migration was applied only to disposable databases. No remote schema
change and no live credentials. Review rollback against actual data before any
migration; never revert to plaintext, insecure TLS or the unverified operational
service. New research package is separate and can be removed without affecting
the legacy source. Historical source interfaces remain in the repository but
their external behavior is now explicitly unavailable. Exact retained routes
do not imply backwards-compatible successful operational requests.

Remaining blockers: missing authoritative legacy data contract and
specialist-reviewed validation evidence; underlying domain ownership
invariants, operational compatibility, licensing, source rights, provider
verification, data quality and full SA06–SA23. The local release gate is a
containment measure, not an assertion those blockers are resolved.
