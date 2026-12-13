import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { LICENCE_CONFIG } from './config.ts';
import { ensurePrivateDir, restrictToCurrentUser } from './fsSecurity.ts';

/** Bump when the schema changes. Older databases are preserved (never dropped) and replaced. */
export const SCHEMA_VERSION = 5;

let dbInstance: DatabaseSync | null = null;
let openedPath = '';
let txDepth = 0;
let afterCommitHooks: Array<() => void> = [];

/* ------------------------------ protection triggers ------------------------------ */

interface ProtectionTrigger {
  name: string;
  table: string;
  event: 'UPDATE' | 'DELETE';
  message: string;
}

export const PROTECTION_TRIGGERS: ProtectionTrigger[] = [
  { name: 'trg_versions_no_update', table: 'licence_versions', event: 'UPDATE', message: 'Issued licence versions are append-only and cannot be modified.' },
  { name: 'trg_versions_no_delete', table: 'licence_versions', event: 'DELETE', message: 'Issued licence versions cannot be deleted.' },
  { name: 'trg_audit_no_update', table: 'licence_audit_events', event: 'UPDATE', message: 'Audit history is append-only; UPDATE is prohibited.' },
  { name: 'trg_audit_no_delete', table: 'licence_audit_events', event: 'DELETE', message: 'Audit history is append-only; DELETE is prohibited.' },
  { name: 'trg_signlog_no_update', table: 'signing_operation_logs', event: 'UPDATE', message: 'Signing operation logs are append-only.' },
  { name: 'trg_signlog_no_delete', table: 'signing_operation_logs', event: 'DELETE', message: 'Signing operation logs cannot be deleted.' },
  { name: 'trg_checkpoint_no_update', table: 'audit_checkpoints', event: 'UPDATE', message: 'Audit checkpoints are append-only.' },
  { name: 'trg_checkpoint_no_delete', table: 'audit_checkpoints', event: 'DELETE', message: 'Audit checkpoints cannot be deleted.' },
  { name: 'trg_certs_no_delete', table: 'signing_certificates', event: 'DELETE', message: 'Signing certificates must be preserved to validate historical documents.' },
  { name: 'trg_requests_no_delete', table: 'issuance_requests', event: 'DELETE', message: 'Issuance requests cannot be deleted.' },
  { name: 'trg_authz_no_delete', table: 'signing_authorisations', event: 'DELETE', message: 'Signer authorisations are revoked, never deleted.' },
];

function triggerDdl(t: ProtectionTrigger): string {
  return `CREATE TRIGGER IF NOT EXISTS ${t.name} BEFORE ${t.event} ON ${t.table}
    BEGIN SELECT RAISE(ABORT, 'TAMPER_PROTECTION: ${t.message}'); END;`;
}

export function verifyProtectionTriggers(): { ok: boolean; missing: string[]; weakened: string[] } {
  const db = getDb();
  const rows = db
    .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger'")
    .all() as Array<{ name: string; sql: string }>;
  const byName = new Map(rows.map((r) => [r.name, r.sql]));
  const missing: string[] = [];
  const weakened: string[] = [];
  for (const t of PROTECTION_TRIGGERS) {
    const sql = byName.get(t.name);
    if (!sql) missing.push(t.name);
    else if (!sql.includes('RAISE(ABORT') || !sql.includes(t.table) || !sql.toUpperCase().includes(`BEFORE ${t.event}`)) {
      weakened.push(t.name);
    }
  }
  return { ok: missing.length === 0 && weakened.length === 0, missing, weakened };
}

/* ---------------------------------- schema ---------------------------------- */

const SCHEMA_SQL = `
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
    not_before TEXT NOT NULL,
    not_after TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'ROTATED', 'REVOKED_COMPROMISED')),
    created_at TEXT NOT NULL,
    created_reason TEXT,
    revoked_at TEXT,
    revocation_reason TEXT,
    compromise_effective_at TEXT
  );

  CREATE TABLE IF NOT EXISTS signing_authorisations (
    user_id TEXT PRIMARY KEY,
    role TEXT NOT NULL,
    can_sign INTEGER NOT NULL DEFAULT 0,
    can_manage_signers INTEGER NOT NULL DEFAULT 0,
    granted_by TEXT NOT NULL,
    granted_at TEXT NOT NULL,
    revoked_at TEXT,
    revoked_by TEXT
  );

  CREATE TABLE IF NOT EXISTS signing_operation_logs (
    op_id TEXT PRIMARY KEY,
    cert_id TEXT,
    licence_id TEXT NOT NULL,
    version_number INTEGER,
    actor_identity TEXT NOT NULL,
    actor_role TEXT NOT NULL,
    unsigned_sha256 TEXT,
    signed_sha256 TEXT,
    started_at TEXT NOT NULL,
    finished_at TEXT NOT NULL,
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
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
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
    issued_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    issuing_corporation TEXT NOT NULL,
    issuing_department TEXT NOT NULL,
    approved_by_id TEXT NOT NULL,
    approved_by_name TEXT NOT NULL,
    approved_by_role TEXT NOT NULL,
    approved_by_designation TEXT NOT NULL,
    owner_snapshot_json TEXT NOT NULL,
    pet_snapshot_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS licence_versions (
    version_id TEXT PRIMARY KEY,
    licence_id TEXT NOT NULL,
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
    signing_cert_id TEXT,
    signing_cert_fingerprint TEXT,
    signature_validation_json TEXT NOT NULL DEFAULT '{}',
    pdf_generated_at TEXT NOT NULL,
    signed_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    approved_by_name TEXT NOT NULL,
    approved_by_designation TEXT NOT NULL,
    issued_at_snapshot TEXT NOT NULL,
    expires_at_snapshot TEXT NOT NULL,
    owner_snapshot_json TEXT NOT NULL,
    pet_snapshot_json TEXT NOT NULL,
    UNIQUE (licence_id, version_number),
    FOREIGN KEY (licence_id) REFERENCES licences(licence_id)
  );

  CREATE TABLE IF NOT EXISTS licence_audit_events (
    seq_no INTEGER PRIMARY KEY AUTOINCREMENT,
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
    checkpoint_id INTEGER PRIMARY KEY AUTOINCREMENT,
    seq_no INTEGER NOT NULL,
    head_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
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
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS auth_sessions (
    session_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    issued_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    revoked_at TEXT,
    revoke_reason TEXT,
    FOREIGN KEY (user_id) REFERENCES auth_users(user_id)
  );
  CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions (user_id);
`;

/** Moves a database from an older schema aside (evidence is preserved, never dropped). */
function preserveLegacyDatabase(dbPath: string): void {
  if (!fs.existsSync(dbPath)) return;
  let version = 0;
  let hasTables = false;
  try {
    const probe = new DatabaseSync(dbPath, { readOnly: true });
    try {
      version = (probe.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
      hasTables =
        (probe.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'").get() as { n: number }).n > 0;
    } finally {
      probe.close();
    }
  } catch {
    version = -1;
    hasTables = true;
  }
  if (version >= SCHEMA_VERSION || !hasTables) return;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  for (const suffix of ['', '-wal', '-shm']) {
    const src = `${dbPath}${suffix}`;
    if (fs.existsSync(src)) fs.renameSync(src, `${dbPath}.legacy-v${version}-${stamp}${suffix}`);
  }
  console.warn(`[licence-db] Legacy database (schema v${version}) preserved as *.legacy-v${version}-${stamp}`);
}

export function closeDb(): void {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore
    }
  }
  dbInstance = null;
  openedPath = '';
  txDepth = 0;
  afterCommitHooks = [];
}

export function getDb(): DatabaseSync {
  const wanted = LICENCE_CONFIG.sqliteDbPath;
  if (dbInstance && openedPath === wanted) return dbInstance;
  if (dbInstance) closeDb();

  ensurePrivateDir(LICENCE_CONFIG.privateDataDir);
  ensurePrivateDir(path.dirname(wanted));
  preserveLegacyDatabase(wanted);

  const db = new DatabaseSync(wanted);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA synchronous = FULL;');
  db.exec('PRAGMA trusted_schema = OFF;');
  const currentVersion = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  db.exec(SCHEMA_SQL);
  if (currentVersion < SCHEMA_VERSION) {
    // Only install protection triggers on initial creation/migration so a dropped trigger on an
    // existing database is detected by verifyProtectionTriggers() rather than silently repaired.
    for (const t of PROTECTION_TRIGGERS) db.exec(triggerDdl(t));
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
  }

  dbInstance = db;
  openedPath = wanted;
  restrictToCurrentUser(path.dirname(wanted));
  return db;
}

/* --------------------------------- transactions --------------------------------- */

/**
 * Runs `fn` inside an IMMEDIATE transaction (joining an outer one if present). `fn` must be
 * synchronous so no other work interleaves. Hooks registered with onCommit() run only after a
 * successful COMMIT and are discarded on ROLLBACK.
 */
export function runInTransaction<T>(fn: () => T): T {
  if (txDepth > 0) return fn();
  const db = getDb();
  db.exec('BEGIN IMMEDIATE');
  txDepth = 1;
  afterCommitHooks = [];
  let result: T;
  try {
    result = fn();
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // connection already rolled back
    }
    txDepth = 0;
    afterCommitHooks = [];
    throw err;
  }
  txDepth = 0;
  const hooks = afterCommitHooks;
  afterCommitHooks = [];
  for (const hook of hooks) {
    try {
      hook();
    } catch (err) {
      console.error('[licence-db] after-commit hook failed:', err instanceof Error ? err.message : 'unknown');
    }
  }
  return result;
}

export function onCommit(hook: () => void): void {
  if (txDepth > 0) afterCommitHooks.push(hook);
  else hook();
}

export function allocateNextLicenceNumber(issueYear: number): string {
  const db = getDb();
  return runInTransaction(() => {
    const existing = db.prepare('SELECT last_seq FROM licence_sequence WHERE year = ?').get(issueYear) as
      | { last_seq: number }
      | undefined;
    const next = (existing?.last_seq ?? 0) + 1;
    if (existing) db.prepare('UPDATE licence_sequence SET last_seq = ? WHERE year = ?').run(next, issueYear);
    else db.prepare('INSERT INTO licence_sequence (year, last_seq) VALUES (?, ?)').run(issueYear, next);
    return `${LICENCE_CONFIG.licencePrefix}-${issueYear}-${String(next).padStart(6, '0')}`;
  });
}
