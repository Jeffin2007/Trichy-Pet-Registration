-- ============================================================================
-- Tiruchirappalli City Municipal Corporation — Pet Registration & Licence System
-- PostgreSQL 14+ Production Schema (UTF-8)
-- Target Deployment: https://www.smarttrichy.in/
-- ============================================================================

-- 1. Official Trichy Municipal Zones (Zones 1-5)
CREATE TABLE IF NOT EXISTS zones (
  zone_id VARCHAR(8) PRIMARY KEY,
  zone_name VARCHAR(80) NOT NULL
);

-- 2. Official Trichy Wards (Wards 1-65 mapped to Zones 1-5)
CREATE TABLE IF NOT EXISTS wards (
  ward_no INTEGER PRIMARY KEY,
  zone_id VARCHAR(8) NOT NULL REFERENCES zones(zone_id) ON UPDATE CASCADE
);

-- 3. Streets per Zone/Ward (seeded + admin/citizen additions)
CREATE TABLE IF NOT EXISTS streets (
  id BIGSERIAL PRIMARY KEY,
  zone_id VARCHAR(8) NOT NULL REFERENCES zones(zone_id) ON UPDATE CASCADE,
  ward_no INTEGER NOT NULL DEFAULT 0,
  street_name VARCHAR(160) NOT NULL,
  created_by VARCHAR(64) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_street UNIQUE (zone_id, ward_no, street_name)
);

-- 4. Users (Pet Owners, Zone Veterinary Officials, Municipal Admins)
CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(64) PRIMARY KEY,
  role VARCHAR(20) NOT NULL CHECK (role IN ('Pet Owner', 'Official', 'Admin')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  can_approve_licences BOOLEAN NOT NULL DEFAULT FALSE,
  can_manage_approvers BOOLEAN NOT NULL DEFAULT FALSE,
  title VARCHAR(10) NOT NULL DEFAULT 'Mr',
  owner_name VARCHAR(140) NOT NULL,
  designation VARCHAR(140) NOT NULL DEFAULT '',
  mobile_number VARCHAR(15) NOT NULL UNIQUE,
  email VARCHAR(160) NULL,
  pin_hash VARCHAR(255) NOT NULL,
  zone VARCHAR(8) NOT NULL,
  ward_no VARCHAR(8) NOT NULL,
  street_name VARCHAR(160) NOT NULL DEFAULT '',
  door_no VARCHAR(64) NOT NULL DEFAULT '',
  locality_building_name VARCHAR(160) NOT NULL DEFAULT '',
  pin_code VARCHAR(10) NOT NULL DEFAULT '620001',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_role_zone ON users (role, zone, active);
CREATE INDEX IF NOT EXISTS idx_users_email ON users (email);

-- 5. Server-side Revocable Sessions (for JWT jti validation & immediate logout/disable)
CREATE TABLE IF NOT EXISTS user_sessions (
  jti VARCHAR(64) PRIMARY KEY,
  user_id VARCHAR(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role VARCHAR(20) NOT NULL,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NULL,
  ip_address VARCHAR(64) NOT NULL DEFAULT '',
  user_agent VARCHAR(255) NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON user_sessions (user_id, revoked_at);

-- 6. Pet Registration Applications
CREATE TABLE IF NOT EXISTS pet_applications (
  id VARCHAR(64) PRIMARY KEY,
  reference_no VARCHAR(48) NOT NULL UNIQUE,
  owner_id VARCHAR(64) NOT NULL REFERENCES users(id),
  owner_name VARCHAR(140) NOT NULL,
  owner_mobile VARCHAR(15) NOT NULL,
  zone VARCHAR(8) NOT NULL,
  ward_no VARCHAR(8) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'Pending Verification'
    CHECK (status IN ('Pending Verification', 'Approved', 'Action Needed')),
  lifecycle_status VARCHAR(20) NOT NULL DEFAULT 'Active'
    CHECK (lifecycle_status IN ('Active', 'Lost', 'Deceased')),
  lifecycle_note VARCHAR(255) NOT NULL DEFAULT '',
  review_note TEXT NOT NULL DEFAULT '',
  pet_name VARCHAR(100) NOT NULL,
  pet_name_norm VARCHAR(100) NOT NULL,
  species VARCHAR(80) NOT NULL,
  breed VARCHAR(100) NOT NULL,
  breed_norm VARCHAR(100) NOT NULL,
  colour VARCHAR(60) NOT NULL,
  sex VARCHAR(16) NOT NULL CHECK (sex IN ('Male', 'Female')),
  age_years INTEGER NOT NULL DEFAULT 0,
  age_months INTEGER NOT NULL DEFAULT 0,
  identification_mark VARCHAR(180) NOT NULL DEFAULT '',
  is_sterilized VARCHAR(5) NOT NULL DEFAULT 'No' CHECK (is_sterilized IN ('Yes', 'No')),
  is_adopted_from_street VARCHAR(5) NOT NULL DEFAULT 'No' CHECK (is_adopted_from_street IN ('Yes', 'No')),
  is_microchipped VARCHAR(5) NOT NULL DEFAULT 'No' CHECK (is_microchipped IN ('Yes', 'No')),
  microchip_number VARCHAR(32) NOT NULL DEFAULT '',
  is_arv_administered VARCHAR(5) NOT NULL DEFAULT 'Yes' CHECK (is_arv_administered IN ('Yes', 'No')),
  arv_date VARCHAR(20) NOT NULL DEFAULT '',
  last_deworming_date VARCHAR(20) NOT NULL DEFAULT '',
  other_vaccination VARCHAR(80) NOT NULL DEFAULT 'None',
  previous_license_no VARCHAR(64) NOT NULL DEFAULT '',
  govt_dispensary_name VARCHAR(140) NOT NULL DEFAULT '',
  vet_doctor_name VARCHAR(140) NOT NULL,
  vet_doctor_mobile VARCHAR(15) NOT NULL,
  vet_council_number VARCHAR(64) NOT NULL,
  address_proof_type VARCHAR(80) NOT NULL DEFAULT '',
  address_proof_number VARCHAR(80) NOT NULL DEFAULT '',
  valid_until VARCHAR(20) NOT NULL,
  renewal_count INTEGER NOT NULL DEFAULT 0,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_owner_pet_unique UNIQUE (owner_id, pet_name_norm, breed_norm)
);

CREATE INDEX IF NOT EXISTS idx_pets_zone_status ON pet_applications (zone, status, submitted_at);
CREATE INDEX IF NOT EXISTS idx_pets_owner ON pet_applications (owner_id);

-- 7. Pet Attachments (stored outside web root; verified by SHA-256)
CREATE TABLE IF NOT EXISTS pet_attachments (
  attachment_id VARCHAR(64) PRIMARY KEY,
  pet_id VARCHAR(64) NOT NULL REFERENCES pet_applications(id) ON DELETE CASCADE,
  doc_type VARCHAR(32) NOT NULL
    CHECK (doc_type IN ('ownerPhoto', 'addressProof', 'petPhoto', 'rabiesCert', 'sterilizationCert', 'transferNoc')),
  file_name VARCHAR(180) NOT NULL,
  mime_type VARCHAR(80) NOT NULL,
  file_size BIGINT NOT NULL,
  sha256_hex CHAR(64) NOT NULL,
  storage_relpath VARCHAR(255) NOT NULL,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_attachments_pet ON pet_attachments (pet_id, doc_type);

-- 8. Structured Ownership Transfers (2-Party + Officer Approval)
CREATE TABLE IF NOT EXISTS ownership_transfers (
  transfer_id VARCHAR(64) PRIMARY KEY,
  pet_id VARCHAR(64) NOT NULL REFERENCES pet_applications(id) ON DELETE CASCADE,
  from_owner_id VARCHAR(64) NOT NULL,
  from_owner_name VARCHAR(140) NOT NULL,
  from_owner_mobile VARCHAR(15) NOT NULL,
  from_zone VARCHAR(8) NOT NULL,
  from_ward_no VARCHAR(8) NOT NULL,
  to_owner_id VARCHAR(64) NOT NULL,
  to_owner_name VARCHAR(140) NOT NULL,
  to_owner_mobile VARCHAR(15) NOT NULL,
  to_zone VARCHAR(8) NOT NULL,
  to_ward_no VARCHAR(8) NOT NULL,
  reason VARCHAR(160) NOT NULL,
  noc_attachment_id VARCHAR(64) NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  resolved_by_id VARCHAR(64) NULL,
  resolved_by_name VARCHAR(140) NULL,
  resolution_note VARCHAR(255) NULL,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_transfers_pet_status ON ownership_transfers (pet_id, status);

-- 9. Atomic Annual Licence Number Sequence
CREATE TABLE IF NOT EXISTS licence_sequence (
  year INTEGER PRIMARY KEY,
  last_seq INTEGER NOT NULL
);

-- 10. Atomic Issuance Slots (prevents incomplete or duplicate issuance)
CREATE TABLE IF NOT EXISTS issuance_requests (
  request_id VARCHAR(64) PRIMARY KEY,
  slot_key VARCHAR(120) NOT NULL,
  action VARCHAR(20) NOT NULL
    CHECK (action IN ('INITIAL_ISSUE', 'AMENDMENT', 'RENEWAL')),
  licence_id VARCHAR(64) NOT NULL,
  licence_number VARCHAR(48) NOT NULL,
  registration_ref VARCHAR(48) NOT NULL,
  target_version INTEGER NOT NULL,
  state VARCHAR(20) NOT NULL DEFAULT 'RESERVED'
    CHECK (state IN ('RESERVED', 'COMMITTED', 'FAILED')),
  actor_id VARCHAR(64) NOT NULL,
  failure_reason VARCHAR(255) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Enforce single active/committed issuance per slot while retaining FAILED rows for audit & safe retry
CREATE UNIQUE INDEX IF NOT EXISTS uq_issuance_active_slot
  ON issuance_requests (slot_key)
  WHERE state IN ('RESERVED', 'COMMITTED');

-- 11. Official Municipal Licences (Authorised Officer Approval Model)
CREATE TABLE IF NOT EXISTS licences (
  licence_id VARCHAR(64) PRIMARY KEY,
  licence_number VARCHAR(48) NOT NULL UNIQUE,
  registration_ref VARCHAR(48) NOT NULL UNIQUE,
  pet_id VARCHAR(64) NOT NULL UNIQUE REFERENCES pet_applications(id),
  current_version INTEGER NOT NULL DEFAULT 1,
  status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'SUSPENDED', 'REVOKED')),
  status_reason VARCHAR(255) NULL,
  issued_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  issuing_corporation VARCHAR(160) NOT NULL,
  issuing_department VARCHAR(160) NOT NULL,
  approved_by_id VARCHAR(64) NOT NULL,
  approved_by_name VARCHAR(140) NOT NULL,
  approved_by_role VARCHAR(20) NOT NULL,
  approved_by_designation VARCHAR(140) NOT NULL,
  owner_snapshot_json JSONB NOT NULL,
  pet_snapshot_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. Immutable Versioned Licence Artefacts (Append-Only)
CREATE TABLE IF NOT EXISTS licence_versions (
  version_id VARCHAR(64) PRIMARY KEY,
  licence_id VARCHAR(64) NOT NULL REFERENCES licences(licence_id),
  licence_number VARCHAR(48) NOT NULL,
  version_number INTEGER NOT NULL,
  issuance_model VARCHAR(32) NOT NULL DEFAULT 'OFFICER_APPROVAL'
    CHECK (issuance_model IN ('OFFICER_APPROVAL', 'LEGACY_PADES_SIGNED')),
  lifecycle_action VARCHAR(20) NOT NULL
    CHECK (lifecycle_action IN ('INITIAL_ISSUE', 'RENEWAL', 'AMENDMENT')),
  action_reason VARCHAR(255) NOT NULL,
  previous_version_id VARCHAR(64) NULL,
  approval_reference VARCHAR(64) NOT NULL,
  approval_event_id VARCHAR(64) NULL,
  issuing_actor_id VARCHAR(64) NOT NULL,
  issuing_actor_role VARCHAR(20) NOT NULL,
  verification_token VARCHAR(96) NOT NULL UNIQUE,
  pdf_sha256 CHAR(64) NOT NULL,
  print_pdf_sha256 CHAR(64) NOT NULL,
  pdf_bytes INTEGER NOT NULL,
  print_pdf_bytes INTEGER NOT NULL,
  pdf_relpath VARCHAR(255) NOT NULL,
  print_pdf_relpath VARCHAR(255) NOT NULL,
  approved_by_name VARCHAR(140) NOT NULL,
  approved_by_designation VARCHAR(140) NOT NULL,
  approved_at TIMESTAMPTZ NOT NULL,
  issued_at_snapshot TIMESTAMPTZ NOT NULL,
  expires_at_snapshot TIMESTAMPTZ NOT NULL,
  owner_snapshot_json JSONB NOT NULL,
  pet_snapshot_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_licence_ver UNIQUE (licence_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_versions_pdf_hash ON licence_versions (pdf_sha256);
CREATE INDEX IF NOT EXISTS idx_versions_print_hash ON licence_versions (print_pdf_sha256);

-- 13. Tamper-Evident Hash-Chained Audit Ledger (Append-Only)
CREATE TABLE IF NOT EXISTS audit_events (
  seq BIGSERIAL PRIMARY KEY,
  event_id VARCHAR(64) NOT NULL UNIQUE,
  licence_id VARCHAR(64) NOT NULL,
  licence_number VARCHAR(48) NOT NULL,
  registration_ref VARCHAR(48) NOT NULL,
  event_type VARCHAR(64) NOT NULL,
  actor_identity VARCHAR(160) NOT NULL,
  actor_role VARCHAR(32) NOT NULL,
  utc_timestamp VARCHAR(40) NOT NULL,
  metadata_json JSONB NOT NULL,
  prev_event_hash CHAR(64) NOT NULL,
  current_event_hash CHAR(64) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_licence ON audit_events (licence_id, seq);

-- 14. Sliding-Window Rate Limiter State
CREATE TABLE IF NOT EXISTS rate_limits (
  bucket_key VARCHAR(128) NOT NULL,
  window_start BIGINT NOT NULL,
  hits INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (bucket_key, window_start)
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_window ON rate_limits (window_start);

-- ============================================================================
-- PostgreSQL Append-Only Triggers (enforce immutability on versions & audit)
-- ============================================================================
CREATE OR REPLACE FUNCTION tcmc_forbid_immutable_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Append-only table "%" cannot be updated or deleted.', TG_TABLE_NAME
    USING ERRCODE = '42501';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_versions_no_update ON licence_versions;
CREATE TRIGGER trg_versions_no_update
  BEFORE UPDATE ON licence_versions
  FOR EACH ROW EXECUTE FUNCTION tcmc_forbid_immutable_mutation();

DROP TRIGGER IF EXISTS trg_versions_no_delete ON licence_versions;
CREATE TRIGGER trg_versions_no_delete
  BEFORE DELETE ON licence_versions
  FOR EACH ROW EXECUTE FUNCTION tcmc_forbid_immutable_mutation();

DROP TRIGGER IF EXISTS trg_audit_no_update ON audit_events;
CREATE TRIGGER trg_audit_no_update
  BEFORE UPDATE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION tcmc_forbid_immutable_mutation();

DROP TRIGGER IF EXISTS trg_audit_no_delete ON audit_events;
CREATE TRIGGER trg_audit_no_delete
  BEFORE DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION tcmc_forbid_immutable_mutation();
