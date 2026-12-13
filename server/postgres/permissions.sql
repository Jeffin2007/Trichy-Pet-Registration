-- Least-Privilege PostgreSQL Role & Permission Setup
-- Run as a database superuser / schema owner AFTER applying schema.sql.
-- Application runtime connects ONLY as tcmc_licence_app (never as superuser or schema owner).

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tcmc_licence_app') THEN
    CREATE ROLE tcmc_licence_app LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tcmc_audit_reader') THEN
    CREATE ROLE tcmc_audit_reader LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
END $$;

REVOKE ALL ON SCHEMA tcmc_licence FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA tcmc_licence FROM PUBLIC;

GRANT USAGE ON SCHEMA tcmc_licence TO tcmc_licence_app, tcmc_audit_reader;

-- Append-only tables: SELECT + INSERT ONLY for runtime app (ZERO UPDATE/DELETE privileges)
GRANT SELECT, INSERT ON TABLE
  tcmc_licence.licence_versions,
  tcmc_licence.licence_audit_events,
  tcmc_licence.signing_operation_logs,
  tcmc_licence.audit_checkpoints
TO tcmc_licence_app;

-- Sequences for append-only BIGSERIAL columns
GRANT USAGE, SELECT ON SEQUENCE
  tcmc_licence.licence_audit_events_seq_no_seq,
  tcmc_licence.audit_checkpoints_checkpoint_id_seq
TO tcmc_licence_app;

-- Mutable operational state tables: SELECT + INSERT + UPDATE (ZERO DELETE privileges)
GRANT SELECT, INSERT, UPDATE ON TABLE
  tcmc_licence.licence_sequence,
  tcmc_licence.signing_certificates,
  tcmc_licence.signing_authorisations,
  tcmc_licence.issuance_requests,
  tcmc_licence.licences,
  tcmc_licence.auth_users,
  tcmc_licence.auth_sessions
TO tcmc_licence_app;

-- Independent audit verifier role: strictly read-only
GRANT SELECT ON ALL TABLES IN SCHEMA tcmc_licence TO tcmc_audit_reader;

COMMIT;
