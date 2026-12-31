-- Additive candidate for a NEW, disposable or explicitly approved schema.
-- Fails if api_keys already exists: no guessed migration of earlier credentials.
-- Operator must separately grant runtime role SELECT only and keep provisioning
-- to a distinct administrative role. Never run against an unreviewed database.
BEGIN;
CREATE TABLE api_keys (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 128),
  key_digest CHAR(64) NOT NULL UNIQUE CHECK (key_digest ~ '^[0-9a-f]{64}$'),
  active BOOLEAN NOT NULL DEFAULT FALSE
);
REVOKE ALL ON api_keys FROM PUBLIC;
COMMIT;
