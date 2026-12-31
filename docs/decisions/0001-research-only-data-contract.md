# ADR 0001 — Isolate non-operational research metadata from the legacy service

**Date:** 2026-12-31. **Status:** accepted by repository owner, research-only contract.
**Baseline:** 5f5a99e63cda15cc561ac0bd8e5b0cd83f7f03ab.

## Context

SA01 demonstrated that the documented database cannot run the legacy authenticated
service correctly. The previous migration has different semantics. Its restoration
would not establish compatibility or independently validate the calculation. Existing
ownership, authentication error, provider availability, licensing and evidence
findings remain open. The owner approved creating a new versioned research-only
contract instead of assuming the deleted schema was correct.

## Decision

Add a small independent TypeScript library under `research/` with a public entry
point, structural JSON Schema, strict runtime validation, and bounded canonical
serialization of archival metadata. The library has no dependency on the legacy
application, storage infrastructure, external service, source-specific parser, or
network. It accepts historical and synthetic metadata only; neither records nor
artifacts are interpreted as operational facts. It does not provide clearance,
aircraft control, navigation commands, live vehicle integration or flight-safety
inferences.

Metadata declarations, including coverage, reference systems, units, vertical
references and uncertainty, are opaque descriptions. Null is explicit unknown.
No coordinate, altitude or atmospheric conversions are inferred. A producer may
claim source identity or rights; hash verification does not authenticate a source,
prove lawful redistribution, or establish data quality. Evidence states cannot
encode a "safe", "clear", "verified" or "complete" verdict. No existing server
routes, storage schemas, data adapters or execution paths were changed.

The contract accepts canonical JSON text rather than arbitrary JavaScript objects.
Exact canonical reserialization rejects duplicate keys, alternate encodings,
unknown fields and trailing bytes. Maximum input size 32 KiB; content verification
is bounded to 4 MiB, for plain local Buffers; shared buffers refused. Metadata keys
and values constrained; untrusted text is never executed. Source-specific data
remain outside this boundary. Artifact verification checks bytes, not scientific
validity. Research consumers must not use the contract as a substitute for access
control, source authenticity, or technical validation.

## Consequences

- The research library can be tested entirely offline without running legacy
  services. Same canonical input has the same SHA-256 record identity; changing
  source identity changes the record identity even when artifact bytes match.
- Full SA02 domain-specific schemas and SA03 operational core parity remain
  incomplete. No claim of completeness for SA01–SA23, source-agnostic analysis,
  fleet interoperability, or production readiness.
- No compatibility promise for new vs legacy records. No destructive migration,
  operational feature activation, remote publication, or license grant.
- No new npm dependencies; compile with the audited backend's pinned TypeScript
  compiler, then import the build entry point without loading that backend.
  Standalone registry publishing and redistribution remain blocked on licensing.
- The structural JSON Schema is not a complete wire or semantic validator:
  duplicate keys and canonical encoding, Unicode scalar validity, calendar
  rollover, chronology, total byte limits and artifact matching are checked
  by runtime code. Do not accept a JSON Schema success alone.
