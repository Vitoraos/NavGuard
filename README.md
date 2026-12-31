# NavGuard — experimental research metadata

NavGuard is an experimental geospatial research project. This local candidate
adds a provider-neutral, offline library for typed archival dataset metadata,
provenance, deterministic inventories, and explicit local provider registration.

**Do not use this software to plan or authorize flights, determine operational
safety or compliance, or control aircraft.** The original domain implementation
has not been independently validated. This release-gated candidate intentionally
does not execute legacy operational endpoints.

## Research library

- [Research contract and SDK](research/README.md)
- [v1 metadata schema](research/schema/dataset-record.v1.schema.json)
- [v2 metadata schema with explicit timestamp origin](research/schema/dataset-record.v2.schema.json)
- [Provider manifest schema](research/schema/provider.v1.schema.json)
- [Architecture implementation tracker](docs/plans/SOURCE_AGNOSTIC_ARCHITECTURE.md)
- [Research-only contract decision](docs/decisions/0001-research-only-data-contract.md)
- [Offline research and legacy release gate](docs/decisions/0002-offline-research-and-legacy-release-gate.md)

Build and test on Node 24, using the existing locked dependencies:

```sh
(cd backend && npm ci --ignore-scripts --no-audit --no-fund)
(cd research && npm test)
python research/test/structural-conformance.py
python research/test/v2-conformance.py
bash research/test/package-smoke.sh
(cd backend && npm run build)
```

The Python checks require Python 3 with jsonschema 4.26.0; no provider API
credentials, network service or live aircraft is needed for the research tests.
Package exports and tests remain private until redistribution rights are established.

## Legacy service status

Historical code and documentation at the audited commit
`5f5a99e63cda15cc561ac0bd8e5b0cd83f7f03ab` remain in Git history.
The original documentation is not a current install or usage guide.

The preserved HTTP entry point is loopback-only and reports
`legacy-disabled` in liveness. All original operational routes refuse execution,
even with a valid credential. A generic authentication migration candidate is
available for a **new, disposable** PostgreSQL schema. It must not be applied
to an unknown existing database. No live provider connection, legacy data
migration, flight analysis, tenant-isolation claim, or production deployment.

The generic release-gate verification harness is
`backend/audit/research-auth-gate.mjs`; it requires an explicit disposable,
empty loopback database and runs only auth, request boundary and denial checks.
See the implementation tracker for commands and observed results.

## License and maintenance

The existing package historically advertised MIT, but a verified repository
license grant and data redistribution rights were absent at the audited commit.
Do not treat this candidate as publicly licensed or production-ready until the
owner resolves those issues. No new license grant is asserted.
