-- Least-Privilege MySQL/MariaDB Grants for https://www.smarttrichy.in/
-- Run as DBA / root AFTER importing 01_schema.sql and 02_seed_trichy_data.sql.
-- Replace '<STRONG_APP_PASSWORD>' and '<STRONG_AUDITOR_PASSWORD>' before running.

CREATE USER IF NOT EXISTS 'tcmc_pet_app'@'localhost' IDENTIFIED BY '<STRONG_APP_PASSWORD>';
CREATE USER IF NOT EXISTS 'tcmc_audit_reader'@'localhost' IDENTIFIED BY '<STRONG_AUDITOR_PASSWORD>';

-- Runtime application user: append-only (SELECT, INSERT ONLY — NO UPDATE/DELETE) on immutable tables
GRANT SELECT, INSERT ON tcmc_pet_registration.licence_versions TO 'tcmc_pet_app'@'localhost';
GRANT SELECT, INSERT ON tcmc_pet_registration.audit_events TO 'tcmc_pet_app'@'localhost';

-- Operational tables: SELECT, INSERT, UPDATE (NO DROP, ALTER, or DELETE except rate_limits cleanup)
GRANT SELECT, INSERT, UPDATE ON tcmc_pet_registration.zones TO 'tcmc_pet_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON tcmc_pet_registration.wards TO 'tcmc_pet_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON tcmc_pet_registration.streets TO 'tcmc_pet_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON tcmc_pet_registration.users TO 'tcmc_pet_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON tcmc_pet_registration.user_sessions TO 'tcmc_pet_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON tcmc_pet_registration.pet_applications TO 'tcmc_pet_app'@'localhost';
GRANT SELECT, INSERT ON tcmc_pet_registration.pet_attachments TO 'tcmc_pet_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON tcmc_pet_registration.ownership_transfers TO 'tcmc_pet_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON tcmc_pet_registration.licence_sequence TO 'tcmc_pet_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON tcmc_pet_registration.issuance_requests TO 'tcmc_pet_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON tcmc_pet_registration.licences TO 'tcmc_pet_app'@'localhost';
GRANT SELECT, INSERT, DELETE ON tcmc_pet_registration.rate_limits TO 'tcmc_pet_app'@'localhost';

-- Independent read-only auditor role
GRANT SELECT ON tcmc_pet_registration.* TO 'tcmc_audit_reader'@'localhost';

FLUSH PRIVILEGES;
