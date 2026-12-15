-- ============================================================================
-- Least-Privilege PostgreSQL Roles & Grants for https://www.smarttrichy.in/
-- Run as superuser (postgres) AFTER importing 01_schema.sql and 02_seed_trichy_data.sql.
-- Replace '<STRONG_APP_PASSWORD>' and '<STRONG_AUDITOR_PASSWORD>' before running.
-- ============================================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tcmc_pet_app') THEN
    CREATE ROLE tcmc_pet_app WITH LOGIN PASSWORD '<STRONG_APP_PASSWORD>';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tcmc_audit_reader') THEN
    CREATE ROLE tcmc_audit_reader WITH LOGIN PASSWORD '<STRONG_AUDITOR_PASSWORD>';
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO tcmc_pet_app, tcmc_audit_reader;

-- Runtime application role: append-only (SELECT, INSERT ONLY — NO UPDATE/DELETE) on immutable tables
GRANT SELECT, INSERT ON TABLE licence_versions, audit_events TO tcmc_pet_app;
GRANT USAGE, SELECT ON SEQUENCE audit_events_seq_seq, streets_id_seq TO tcmc_pet_app;

-- Operational tables: SELECT, INSERT, UPDATE (NO DROP, TRUNCATE, or DELETE except rate_limits cleanup)
GRANT SELECT, INSERT, UPDATE ON TABLE
  zones, wards, streets, users, user_sessions,
  pet_applications, ownership_transfers, licence_sequence,
  issuance_requests, licences
TO tcmc_pet_app;

GRANT SELECT, INSERT ON TABLE pet_attachments TO tcmc_pet_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE rate_limits TO tcmc_pet_app;

-- Independent read-only auditor role
GRANT SELECT ON ALL TABLES IN SCHEMA public TO tcmc_audit_reader;
