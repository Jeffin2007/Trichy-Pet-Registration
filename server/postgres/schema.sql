-- Tiruchirappalli City Municipal Corporation — Pet Registration Licence
-- Production PostgreSQL 15+ Schema (mirrors SQLite schema v3 with strict append-only triggers)

BEGIN;

CREATE SCHEMA IF NOT EXISTS tcmc_licence;
SET search_path TO tcmc_licence, public;

CREATE TABLE IF NOT EXISTS licence_sequence (
  year INTEGER PRIMARY KEY,
  last_seq INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS signing_certificates (
  cert_id TEXT PRIMARY KEY,
  subject_dn TEXT NOT NULL,
  issuer_dn TEXT NOT NULL,
  serial_hex TEXT NOT NULL UNIQUE,
  sha256_fingerprint TEXT NOT NULL UNIQUE,
  signer_cert_pem TEXT NOT NULL,
  intermediates_pem TEXT NOT NULL DEFAULT '',
  root_ca_pem TEXT NOT NULL,
  provider TEXT NOT NULL,
  keystore_ref TEXT NOT NULL,
  trust_class TEXT NOT NULL,
  not_before TIMESTAMPTZ NOT NULL,
  not_after TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'ROTATED', 'REVOKED_COMPROMISED')),
  created_at TIMESTAMPTZ NOT NULL,
  created_reason TEXT,
  revoked_at TIMESTAMPTZ,
  revocation_reason TEXT,
  compromise_effective_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS signing_authorisations (
  user_id TEXT PRIMARY KEY,
  role TEXT NOT NULL,
  can_sign BOOLEAN NOT NULL DEFAULT FALSE,
  can_manage_signers BOOLEAN NOT NULL DEFAULT FALSE,
  granted_by TEXT NOT NULL,
  granted_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revoked_by TEXT
);

CREATE TABLE IF NOT EXISTS signing_operation_logs (
  op_id TEXT PRIMARY KEY,
  cert_id TEXT REFERENCES signing_certificates(cert_id),
  licence_id TEXT NOT NULL,
  version_number INTEGER,
  actor_identity TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  unsigned_sha256 TEXT,
  signed_sha256 TEXT,
  started_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('SUCCESS', 'FAILED', 'DENIED')),
  failure_reason TEXT
);

CREATE TABLE IF NOT EXISTS issuance_requests (
  request_id TEXT PRIMARY KEY,
  slot_key TEXT NOT NULL UNIQUE,
  client_idempotency_key TEXT UNIQUE,
  action TEXT NOT NULL,
  licence_id TEXT NOT NULL,
  licence_number TEXT NOT NULL,
  registration_ref TEXT NOT NULL,
  target_version INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('RESERVED', 'COMMITTED', 'FAILED', 'RECOVERY_REQUIRED')),
  attempts INTEGER NOT NULL DEFAULT 1,
  actor_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  failure_reason TEXT
);

CREATE TABLE IF NOT EXISTS licences (
  licence_id TEXT PRIMARY KEY,
  licence_number TEXT NOT NULL UNIQUE,
  registration_ref TEXT NOT NULL UNIQUE,
  pet_id TEXT NOT NULL,
  current_version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'SUSPENDED', 'REVOKED')),
  status_reason TEXT,
  issued_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  issuing_corporation TEXT NOT NULL,
  issuing_department TEXT NOT NULL,
  approved_by_id TEXT NOT NULL,
  approved_by_name TEXT NOT NULL,
  approved_by_role TEXT NOT NULL,
  approved_by_designation TEXT NOT NULL,
  owner_snapshot_json JSONB NOT NULL,
  pet_snapshot_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS licence_versions (
  version_id TEXT PRIMARY KEY,
  licence_id TEXT NOT NULL REFERENCES licences(licence_id),
  licence_number TEXT NOT NULL,
  version_number INTEGER NOT NULL,
  document_type TEXT NOT NULL DEFAULT 'PET_REGISTRATION_LICENCE',
  issuance_model TEXT NOT NULL DEFAULT 'OFFICER_APPROVAL' CHECK (issuance_model IN ('OFFICER_APPROVAL', 'LEGACY_PADES_SIGNED')),
  lifecycle_action TEXT NOT NULL CHECK (lifecycle_action IN ('INITIAL_ISSUE', 'RENEWAL', 'AMENDMENT')),
  action_reason TEXT NOT NULL,
  previous_version_id TEXT,
  approval_reference TEXT NOT NULL,
  approval_event_id TEXT,
  issuing_actor_id TEXT NOT NULL,
  issuing_actor_role TEXT NOT NULL,
  verification_token TEXT NOT NULL UNIQUE,
  unsigned_pdf_sha256 TEXT NOT NULL,
  signed_pdf_sha256 TEXT NOT NULL,
  print_pdf_sha256 TEXT NOT NULL,
  signed_pdf_bytes INTEGER NOT NULL,
  print_pdf_bytes INTEGER NOT NULL,
  signed_pdf_relpath TEXT NOT NULL UNIQUE,
  print_pdf_relpath TEXT NOT NULL UNIQUE,
  signing_cert_id TEXT REFERENCES signing_certificates(cert_id),
  signing_cert_fingerprint TEXT,
  signature_validation_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  pdf_generated_at TIMESTAMPTZ NOT NULL,
  signed_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  approved_by_name TEXT NOT NULL,
  approved_by_designation TEXT NOT NULL,
  issued_at_snapshot TIMESTAMPTZ NOT NULL,
  expires_at_snapshot TIMESTAMPTZ NOT NULL,
  owner_snapshot_json JSONB NOT NULL,
  pet_snapshot_json JSONB NOT NULL,
  UNIQUE (licence_id, version_number)
);

CREATE TABLE IF NOT EXISTS licence_audit_events (
  seq_no BIGSERIAL PRIMARY KEY,
  event_id TEXT NOT NULL UNIQUE,
  licence_id TEXT NOT NULL,
  licence_number TEXT NOT NULL,
  registration_ref TEXT NOT NULL,
  event_type TEXT NOT NULL,
  actor_identity TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  utc_timestamp TEXT NOT NULL,
  metadata_json TEXT NOT NULL,
  hash_version INTEGER NOT NULL,
  prev_event_hash TEXT NOT NULL UNIQUE,
  current_event_hash TEXT NOT NULL UNIQUE
);
CREATE INDEX IF NOT EXISTS idx_audit_licence ON licence_audit_events (licence_id, seq_no);

CREATE TABLE IF NOT EXISTS audit_checkpoints (
  checkpoint_id BIGSERIAL PRIMARY KEY,
  seq_no BIGINT NOT NULL,
  head_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  prev_checkpoint_hash TEXT NOT NULL,
  checkpoint_hash TEXT NOT NULL UNIQUE,
  checkpoint_hmac TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_users (
  user_id TEXT PRIMARY KEY,
  mobile_number TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('Pet Owner', 'Official', 'Admin')),
  designation TEXT NOT NULL DEFAULT '',
  zone TEXT NOT NULL DEFAULT '4',
  ward_no TEXT NOT NULL DEFAULT '51',
  pin_salt TEXT NOT NULL,
  pin_hash TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  session_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES auth_users(user_id),
  issued_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revoke_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions (user_id);

-- Append-only tamper protection triggers
CREATE OR REPLACE FUNCTION tcmc_licence.forbid_mutation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'TAMPER_PROTECTION: % on %.% is prohibited (append-only record).',
    TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME;
END;
$$;

DROP TRIGGER IF EXISTS trg_versions_no_mutate ON licence_versions;
CREATE TRIGGER trg_versions_no_mutate
  BEFORE UPDATE OR DELETE ON licence_versions
  FOR EACH ROW EXECUTE FUNCTION tcmc_licence.forbid_mutation();

DROP TRIGGER IF EXISTS trg_audit_no_mutate ON licence_audit_events;
CREATE TRIGGER trg_audit_no_mutate
  BEFORE UPDATE OR DELETE ON licence_audit_events
  FOR EACH ROW EXECUTE FUNCTION tcmc_licence.forbid_mutation();

DROP TRIGGER IF EXISTS trg_signlog_no_mutate ON signing_operation_logs;
CREATE TRIGGER trg_signlog_no_mutate
  BEFORE UPDATE OR DELETE ON signing_operation_logs
  FOR EACH ROW EXECUTE FUNCTION tcmc_licence.forbid_mutation();

DROP TRIGGER IF EXISTS trg_checkpoint_no_mutate ON audit_checkpoints;
CREATE TRIGGER trg_checkpoint_no_mutate
  BEFORE UPDATE OR DELETE ON audit_checkpoints
  FOR EACH ROW EXECUTE FUNCTION tcmc_licence.forbid_mutation();

DROP TRIGGER IF EXISTS trg_certs_no_delete ON signing_certificates;
CREATE TRIGGER trg_certs_no_delete
  BEFORE DELETE ON signing_certificates
  FOR EACH ROW EXECUTE FUNCTION tcmc_licence.forbid_mutation();

DROP TRIGGER IF EXISTS trg_requests_no_delete ON issuance_requests;
CREATE TRIGGER trg_requests_no_delete
  BEFORE DELETE ON issuance_requests
  FOR EACH ROW EXECUTE FUNCTION tcmc_licence.forbid_mutation();

DROP TRIGGER IF EXISTS trg_authz_no_delete ON signing_authorisations;
CREATE TRIGGER trg_authz_no_delete
  BEFORE DELETE ON signing_authorisations
  FOR EACH ROW EXECUTE FUNCTION tcmc_licence.forbid_mutation();

COMMIT;
