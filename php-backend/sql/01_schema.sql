-- Tiruchirappalli City Municipal Corporation (https://www.smarttrichy.in/)
-- Pet Registration & Official Licence System — MySQL 8.0+ / MariaDB 10.6+ Schema
-- Engine: InnoDB | Charset: utf8mb4_unicode_ci

SET NAMES utf8mb4;
SET time_zone = '+00:00';

CREATE DATABASE IF NOT EXISTS tcmc_pet_registration
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE tcmc_pet_registration;

-- 1. Official Tiruchirappalli Corporation Zones & Wards (5 Zones, 65 Wards)
CREATE TABLE IF NOT EXISTS zones (
  zone_id VARCHAR(8) PRIMARY KEY,
  zone_label VARCHAR(80) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS wards (
  ward_no VARCHAR(8) PRIMARY KEY,
  zone_id VARCHAR(8) NOT NULL,
  CONSTRAINT fk_wards_zone FOREIGN KEY (zone_id) REFERENCES zones(zone_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS streets (
  street_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  zone_id VARCHAR(8) NOT NULL,
  ward_no VARCHAR(8) NOT NULL DEFAULT '',
  street_name VARCHAR(160) NOT NULL,
  created_by VARCHAR(64) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_street_zone_ward_name (zone_id, ward_no, street_name),
  KEY idx_streets_zone_ward (zone_id, ward_no),
  CONSTRAINT fk_streets_zone FOREIGN KEY (zone_id) REFERENCES zones(zone_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Users & Role-Based Permissions (Pet Owner, Official, Admin)
CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(64) PRIMARY KEY,
  role ENUM('Pet Owner', 'Official', 'Admin') NOT NULL DEFAULT 'Pet Owner',
  can_approve_licences TINYINT(1) NOT NULL DEFAULT 0,
  can_manage_approvers TINYINT(1) NOT NULL DEFAULT 0,
  designation VARCHAR(120) NOT NULL DEFAULT 'Citizen',
  title ENUM('Mr', 'Mrs', 'Miss') NOT NULL DEFAULT 'Mr',
  owner_name VARCHAR(120) NOT NULL,
  mobile_number VARCHAR(15) NOT NULL,
  email VARCHAR(160) NOT NULL,
  pin_hash VARCHAR(255) NOT NULL,
  state VARCHAR(80) NOT NULL DEFAULT 'Tamilnadu / தமிழ்நாடு',
  zone VARCHAR(8) NOT NULL,
  ward_no VARCHAR(8) NOT NULL,
  street_name VARCHAR(160) NOT NULL,
  door_no VARCHAR(40) NOT NULL,
  locality_building_name VARCHAR(160) NOT NULL,
  pin_code VARCHAR(10) NOT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_users_mobile (mobile_number),
  UNIQUE KEY uq_users_email (email),
  KEY idx_users_role_zone (role, zone),
  CONSTRAINT fk_users_zone FOREIGN KEY (zone) REFERENCES zones(zone_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Server-Side Revocable Authentication Sessions (HS256 JWT + HttpOnly Cookie)
CREATE TABLE IF NOT EXISTS user_sessions (
  session_id VARCHAR(64) PRIMARY KEY,
  user_id VARCHAR(64) NOT NULL,
  issued_at DATETIME(3) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  revoked_at DATETIME(3) NULL,
  revoke_reason VARCHAR(160) NULL,
  ip_address VARCHAR(45) NULL,
  user_agent VARCHAR(255) NULL,
  KEY idx_sessions_user (user_id),
  KEY idx_sessions_expires (expires_at),
  CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Pet Registration Applications (matches frontend PetApplication model)
CREATE TABLE IF NOT EXISTS pet_applications (
  id VARCHAR(64) PRIMARY KEY,
  reference_no VARCHAR(40) NOT NULL,
  owner_id VARCHAR(64) NOT NULL,
  zone VARCHAR(8) NOT NULL,
  ward_no VARCHAR(8) NOT NULL,
  status ENUM('Pending Verification', 'Approved', 'Action Needed') NOT NULL DEFAULT 'Pending Verification',
  lifecycle_status ENUM('Active', 'Lost', 'Deceased') NOT NULL DEFAULT 'Active',
  lifecycle_note VARCHAR(255) NOT NULL DEFAULT '',
  review_note VARCHAR(500) NOT NULL DEFAULT '',
  submitted_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  valid_until DATE NOT NULL,
  renewal_count INT UNSIGNED NOT NULL DEFAULT 0,

  -- Pet details
  pet_name VARCHAR(80) NOT NULL,
  species VARCHAR(60) NOT NULL,
  identification_mark VARCHAR(200) NOT NULL DEFAULT '',
  breed VARCHAR(80) NOT NULL,
  colour VARCHAR(80) NOT NULL,
  sex ENUM('Male', 'Female') NOT NULL,
  age_years VARCHAR(8) NOT NULL DEFAULT '0',
  age_months VARCHAR(8) NOT NULL DEFAULT '0',
  is_sterilized ENUM('Yes', 'No') NOT NULL DEFAULT 'No',
  is_adopted_from_street ENUM('Yes', 'No') NOT NULL DEFAULT 'No',
  is_microchipped ENUM('Yes', 'No') NOT NULL DEFAULT 'No',
  microchip_number VARCHAR(32) NOT NULL DEFAULT '',
  is_arv_administered ENUM('Yes', 'No') NOT NULL DEFAULT 'No',
  arv_date VARCHAR(20) NOT NULL DEFAULT '',
  last_deworming_date VARCHAR(20) NOT NULL DEFAULT '',
  other_vaccination VARCHAR(160) NOT NULL DEFAULT '',
  previous_license_no VARCHAR(60) NOT NULL DEFAULT '',

  -- Veterinary consultant details
  govt_dispensary_name VARCHAR(160) NOT NULL DEFAULT '',
  vet_doctor_name VARCHAR(120) NOT NULL DEFAULT '',
  vet_doctor_mobile VARCHAR(15) NOT NULL DEFAULT '',
  vet_council_number VARCHAR(60) NOT NULL DEFAULT '',

  -- Address proof metadata
  address_proof_type VARCHAR(80) NOT NULL DEFAULT '',
  address_proof_number VARCHAR(80) NOT NULL DEFAULT '',

  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_pet_reference_no (reference_no),
  -- Blocks duplicate pet entries (same owner + pet name + species + breed)
  UNIQUE KEY uq_owner_pet_identity (owner_id, pet_name, species, breed),
  KEY idx_pets_zone_status (zone, status),
  KEY idx_pets_owner (owner_id),
  CONSTRAINT fk_pets_owner FOREIGN KEY (owner_id) REFERENCES users(id),
  CONSTRAINT fk_pets_zone FOREIGN KEY (zone) REFERENCES zones(zone_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Uploaded Documents (stored privately outside web root with SHA-256 integrity)
CREATE TABLE IF NOT EXISTS pet_attachments (
  attachment_id VARCHAR(64) PRIMARY KEY,
  pet_id VARCHAR(64) NOT NULL,
  doc_type ENUM('ownerPhoto', 'addressProof', 'petPhoto', 'rabiesCert', 'sterilizationCert', 'transferNoc') NOT NULL,
  original_name VARCHAR(200) NOT NULL,
  mime_type VARCHAR(80) NOT NULL,
  file_size INT UNSIGNED NOT NULL,
  sha256_hex CHAR(64) NOT NULL,
  storage_relpath VARCHAR(255) NOT NULL,
  uploaded_by VARCHAR(64) NOT NULL,
  uploaded_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_attachment_relpath (storage_relpath),
  KEY idx_attachments_pet_type (pet_id, doc_type),
  CONSTRAINT fk_attachments_pet FOREIGN KEY (pet_id) REFERENCES pet_applications(id),
  CONSTRAINT fk_attachments_user FOREIGN KEY (uploaded_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Structured Ownership Transfer Requests & Chain of Custody
CREATE TABLE IF NOT EXISTS ownership_transfers (
  transfer_id VARCHAR(64) PRIMARY KEY,
  pet_id VARCHAR(64) NOT NULL,
  from_owner_id VARCHAR(64) NOT NULL,
  to_owner_id VARCHAR(64) NOT NULL,
  reason VARCHAR(160) NOT NULL,
  noc_attachment_id VARCHAR(64) NULL,
  status ENUM('PENDING', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
  requested_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  resolved_at DATETIME(3) NULL,
  resolved_by_id VARCHAR(64) NULL,
  resolution_note VARCHAR(300) NOT NULL DEFAULT '',
  KEY idx_transfers_pet_status (pet_id, status),
  CONSTRAINT fk_transfers_pet FOREIGN KEY (pet_id) REFERENCES pet_applications(id),
  CONSTRAINT fk_transfers_from FOREIGN KEY (from_owner_id) REFERENCES users(id),
  CONSTRAINT fk_transfers_to FOREIGN KEY (to_owner_id) REFERENCES users(id),
  CONSTRAINT fk_transfers_resolver FOREIGN KEY (resolved_by_id) REFERENCES users(id),
  CONSTRAINT fk_transfers_noc FOREIGN KEY (noc_attachment_id) REFERENCES pet_attachments(attachment_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Official Pet Registration Licences (Authorised Officer Approval Model)
CREATE TABLE IF NOT EXISTS licence_sequence (
  year INT UNSIGNED PRIMARY KEY,
  last_seq INT UNSIGNED NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS issuance_requests (
  request_id VARCHAR(64) PRIMARY KEY,
  slot_key VARCHAR(120) NOT NULL,
  action VARCHAR(32) NOT NULL,
  licence_id VARCHAR(64) NOT NULL,
  licence_number VARCHAR(40) NOT NULL,
  registration_ref VARCHAR(40) NOT NULL,
  target_version INT UNSIGNED NOT NULL,
  state ENUM('RESERVED', 'COMMITTED', 'FAILED', 'RECOVERY_REQUIRED') NOT NULL DEFAULT 'RESERVED',
  actor_id VARCHAR(64) NOT NULL,
  failure_reason VARCHAR(200) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_issuance_slot (slot_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS licences (
  licence_id VARCHAR(64) PRIMARY KEY,
  licence_number VARCHAR(40) NOT NULL,
  registration_ref VARCHAR(40) NOT NULL,
  pet_id VARCHAR(64) NOT NULL,
  current_version INT UNSIGNED NOT NULL DEFAULT 1,
  status ENUM('ACTIVE', 'SUSPENDED', 'REVOKED') NOT NULL DEFAULT 'ACTIVE',
  status_reason VARCHAR(300) NULL,
  issued_at DATETIME(3) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  issuing_corporation VARCHAR(160) NOT NULL,
  issuing_department VARCHAR(160) NOT NULL,
  approved_by_id VARCHAR(64) NOT NULL,
  approved_by_name VARCHAR(120) NOT NULL,
  approved_by_role VARCHAR(32) NOT NULL,
  approved_by_designation VARCHAR(120) NOT NULL,
  owner_snapshot_json JSON NOT NULL,
  pet_snapshot_json JSON NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_licence_number (licence_number),
  UNIQUE KEY uq_licence_reg_ref (registration_ref),
  CONSTRAINT fk_licences_pet FOREIGN KEY (pet_id) REFERENCES pet_applications(id),
  CONSTRAINT fk_licences_approver FOREIGN KEY (approved_by_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. Immutable Versioned Licence Documents (append-only, preserved across amendments & renewals)
CREATE TABLE IF NOT EXISTS licence_versions (
  version_id VARCHAR(64) PRIMARY KEY,
  licence_id VARCHAR(64) NOT NULL,
  licence_number VARCHAR(40) NOT NULL,
  version_number INT UNSIGNED NOT NULL,
  issuance_model ENUM('OFFICER_APPROVAL', 'LEGACY_PADES_SIGNED') NOT NULL DEFAULT 'OFFICER_APPROVAL',
  lifecycle_action ENUM('INITIAL_ISSUE', 'RENEWAL', 'AMENDMENT') NOT NULL,
  action_reason VARCHAR(300) NOT NULL,
  previous_version_id VARCHAR(64) NULL,
  approval_reference VARCHAR(40) NOT NULL,
  approval_event_id VARCHAR(64) NOT NULL,
  issuing_actor_id VARCHAR(64) NOT NULL,
  issuing_actor_role VARCHAR(32) NOT NULL,
  verification_token VARCHAR(64) NOT NULL,
  pdf_sha256 CHAR(64) NOT NULL,
  print_pdf_sha256 CHAR(64) NOT NULL,
  pdf_bytes INT UNSIGNED NOT NULL,
  print_pdf_bytes INT UNSIGNED NOT NULL,
  pdf_relpath VARCHAR(255) NOT NULL,
  print_pdf_relpath VARCHAR(255) NOT NULL,
  approved_by_name VARCHAR(120) NOT NULL,
  approved_by_designation VARCHAR(120) NOT NULL,
  approved_at DATETIME(3) NOT NULL,
  issued_at_snapshot DATETIME(3) NOT NULL,
  expires_at_snapshot DATETIME(3) NOT NULL,
  owner_snapshot_json JSON NOT NULL,
  pet_snapshot_json JSON NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_licence_ver (licence_id, version_number),
  UNIQUE KEY uq_ver_token (verification_token),
  UNIQUE KEY uq_ver_pdf_path (pdf_relpath),
  UNIQUE KEY uq_ver_print_path (print_pdf_relpath),
  KEY idx_ver_pdf_sha (pdf_sha256),
  KEY idx_ver_print_sha (print_pdf_sha256),
  CONSTRAINT fk_versions_licence FOREIGN KEY (licence_id) REFERENCES licences(licence_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9. Append-Only SHA-256 Hash-Chained Audit Ledger
CREATE TABLE IF NOT EXISTS audit_events (
  seq_no BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id VARCHAR(64) NOT NULL,
  licence_id VARCHAR(64) NOT NULL,
  licence_number VARCHAR(40) NOT NULL,
  registration_ref VARCHAR(40) NOT NULL,
  event_type VARCHAR(64) NOT NULL,
  actor_identity VARCHAR(180) NOT NULL,
  actor_role VARCHAR(32) NOT NULL,
  utc_timestamp VARCHAR(32) NOT NULL,
  metadata_json LONGTEXT NOT NULL,
  hash_version SMALLINT UNSIGNED NOT NULL DEFAULT 2,
  prev_event_hash CHAR(64) NOT NULL,
  current_event_hash CHAR(64) NOT NULL,
  UNIQUE KEY uq_audit_event_id (event_id),
  UNIQUE KEY uq_audit_prev_hash (prev_event_hash),
  UNIQUE KEY uq_audit_curr_hash (current_event_hash),
  KEY idx_audit_licence_seq (licence_id, seq_no)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 10. Multi-Worker Sliding-Window Rate Limiter
CREATE TABLE IF NOT EXISTS rate_limits (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  bucket_key VARCHAR(160) NOT NULL,
  hit_at_ms BIGINT UNSIGNED NOT NULL,
  KEY idx_ratelimit_bucket_time (bucket_key, hit_at_ms)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Append-Only Tamper-Protection Triggers
DELIMITER $$

DROP TRIGGER IF EXISTS trg_versions_no_update$$
CREATE TRIGGER trg_versions_no_update
BEFORE UPDATE ON licence_versions
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000'
    SET MESSAGE_TEXT = 'TAMPER_PROTECTION: Issued licence_versions records are append-only and cannot be modified.';
END$$

DROP TRIGGER IF EXISTS trg_versions_no_delete$$
CREATE TRIGGER trg_versions_no_delete
BEFORE DELETE ON licence_versions
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000'
    SET MESSAGE_TEXT = 'TAMPER_PROTECTION: Issued licence_versions records cannot be deleted.';
END$$

DROP TRIGGER IF EXISTS trg_audit_no_update$$
CREATE TRIGGER trg_audit_no_update
BEFORE UPDATE ON audit_events
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000'
    SET MESSAGE_TEXT = 'TAMPER_PROTECTION: audit_events is append-only; UPDATE is prohibited.';
END$$

DROP TRIGGER IF EXISTS trg_audit_no_delete$$
CREATE TRIGGER trg_audit_no_delete
BEFORE DELETE ON audit_events
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000'
    SET MESSAGE_TEXT = 'TAMPER_PROTECTION: audit_events is append-only; DELETE is prohibited.';
END$$

DELIMITER ;
