# NavGuard research data contract (v1, local candidate)

A standalone metadata and archival byte-identity boundary for offline research.
Not a flight-analysis or navigation library. No live data, aircraft control,
operational authorization, or safety assessment. Existing NavGuard API is not
modified and remains independently unverified.

## Verify

From the repository root, using Node 24 and the committed backend lockfile:

```sh
(cd backend && npm ci --ignore-scripts --no-audit --no-fund)
backend/node_modules/.bin/tsc -p research/tsconfig.json
node --test research/test/contract.test.cjs
# Optional independent structural conformance check: Python 3 and jsonschema 4.26.0
python research/test/structural-conformance.py
```

The TypeScript build exports `research/dist/index.js` and declarations.
Do not publish the package before the repository's licensing rights are established.

## Integration boundary

The versioned machine-readable structural contract is
`schema/dataset-record.v1.schema.json`. All required fields must be present.
For absent knowledge, use explicit null (or an admitted unknown-quality state).
Source fields and rights are asserted by the producer; registry authentication
and ownership enforcement are not implemented in this package.

Canonical wire format is UTF-8 JSON with recursively lexicographically sorted
object keys, no whitespace or trailing newline, default JavaScript JSON string
escaping and decimal safe-integer artifact byte count. Field names are ASCII.
Do not run ordinary JSON parsing and reserialization on untrusted wire text
before validation: doing so can erase duplicate keys. The caller must use strict
UTF-8 decoding when receiving raw bytes. This library takes strings, not raw
network byte streams. Structural validation alone cannot validate the canonical
format or semantic checks.

Public functions:
- `readRecord(wire: unknown)`: validated, frozen metadata or typed ContractError.
- `recordIdentity(wire: unknown)`: digest of validated canonical metadata.
- `verifyArtifact(wire: unknown, bytes: unknown)`: byte length and digest check
  for a local Buffer, returns explicitly **byte-match-only**, never authenticity.

Compare hashes only for matching representation; no evidence fusion, data trust,
geospatial meaning, source authorization, licensing validation, or safe-flight
semantics. Do not feed these records into the legacy service. Null coverage/units/
references are not equivalent to any default.

The runtime enforces 32 KiB record limit, 32 metadata entries, 4 MiB artifact limit,
UTC timestamp precision, calendar validity, observed-before-ingested ordering,
strict effective-period order, no live modes, explicit limited quality states,
and rejection of undeclared fields, alternate encodings and duplicate keys.

The structural test deliberately distinguishes schema checks from runtime-only
checks; JSON Schema format annotations are not universally enforced by validators.

## v2 provenance and offline provider SDK

The private candidate is now 0.2.0. Existing v1 record reader and schema remain
available unchanged in meaning. New snapshots and providers require v2;
migration from v1 is **not automatic** because timestamp origin cannot be
inferred. The new `timestampOrigin` object has three explicitly different
claims:

| Kind | reportedAt | observedAt |
|---|---|---|
| source-observed | claimed source observation timestamp | same timestamp |
| provider-assigned | timestamp assigned by provider | null (actual observation unknown) |
| unknown | null | null |

This is declared provenance, not proof that the producer is truthful. The
machine-readable structural schema is `schema/dataset-record.v2.schema.json`.
`readRecordV2`, `recordIdentityV2`, and `verifyArtifactV2` validate and identify
v2 records and check opaque artifact bytes. The runtime also checks cross-field
equality, ordering, wire canonicality and size.

`buildResearchSnapshot('synthetic' | 'historical', wires)` produces an immutable
inventory of validated v2 canonical records, sorted by digest. It refuses
mixed modes, empty submissions and conflicting content for an identical
source/version/external ID, and deduplicates exact bytes only. It contains
source-labelled metadata counts, **not** analysis of hazards, coverage,
freshness, fitness or source authority. It has no clock, IO or backend dependency.
Replay the returned canonical wires in the same mode to reproduce the digest.
Maximum 256 input records and 2 MiB of total wire data per snapshot.

`ResearchProviderRegistry` explicitly registers a bounded canonical manifest,
lists immutable declarations, admits source-matching record batches, and
revokes handles. It supports only the `archival-metadata` capability and
historical/synthetic modes. Read the `schema/provider.v1.schema.json` contract.
One active registration per source; replacement requires explicit unregistration.
Maximum 32 registrations. Registration does not imply external source trust.
The opaque handle is an in-process object-identity capability for a trusted
operator; it is not external authentication. Never expose the registry object
to untrusted plugins. No dynamic loader, external provider request, secret
vault, network adapter or provider health claim exists. Source acquisition is
outside this SDK.

Repeatable independent package integration is in `test/package-smoke.sh`;
it packages the private build, extracts into an empty consumer, registers
two synthetic metadata producers without access to core internals, admits
both, and proves failure upon a substituted source or revoked handle.

```sh
(cd research && npm test)
python research/test/structural-conformance.py
python research/test/v2-conformance.py
bash research/test/package-smoke.sh
```
