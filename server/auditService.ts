import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { LICENCE_CONFIG, isProductionMode } from './config.ts';
import { closeDb, getDb, onCommit, runInTransaction, verifyProtectionTriggers } from './db.ts';
import { ensurePrivateDir, restrictToCurrentUser } from './fsSecurity.ts';
import { anchorCheckpointExternally, replicateEventToExternalWorm } from './externalAuditStorage.ts';

/* ------------------------------------------------------------------------------------ */
/* Types                                                                                 */
/* ------------------------------------------------------------------------------------ */

export const SYSTEM_AUDIT_ID = 'SYSTEM-AUDIT';
export const SYSTEM_PKI_ID = 'SYSTEM-PKI';

export type LicenceAuditEventType =
  | 'LICENCE_ISSUANCE_REQUESTED'
  | 'ISSUANCE_REJECTED'
  | 'APPROVAL_DENIED'
  | 'REGISTRATION_APPROVED'
  | 'OFFICER_APPROVAL_RECORDED'
  | 'ISSUANCE_FAILED'
  | 'PDF_GENERATED'
  | 'ORIGINAL_PDF_STORED'
  | 'LICENCE_ISSUED'
  | 'LICENCE_DOWNLOADED'
  | 'DOWNLOAD_INTEGRITY_FAILURE'
  | 'LICENCE_AMENDED'
  | 'LICENCE_RENEWED'
  | 'LICENCE_SUSPENDED'
  | 'LICENCE_REVOKED'
  | 'LICENCE_REACTIVATED'
  | 'ARTIFACT_QUARANTINED'
  | 'ISSUANCE_RECOVERED'
  | 'APPROVER_AUTHORISED'
  | 'APPROVER_REVOKED'
  | 'AUDIT_VERIFIED'
  | 'AUDIT_CHECKPOINT_CREATED'
  | 'AUDIT_RESTORED'
  // Preserved historical event types from legacy signed records
  | 'SIGNING_INITIATED'
  | 'SIGNING_COMPLETED'
  | 'SIGNING_FAILED'
  | 'SIGNING_KEY_ROTATED'
  | 'SIGNING_KEY_COMPROMISED_REVOKED'
  | 'SIGNER_AUTHORISED'
  | 'SIGNER_REVOKED';

export interface LicenceAuditEventRow {
  seq_no: number;
  event_id: string;
  licence_id: string;
  licence_number: string;
  registration_ref: string;
  event_type: LicenceAuditEventType;
  actor_identity: string;
  actor_role: string;
  utc_timestamp: string;
  metadata_json: string;
  hash_version: number;
  prev_event_hash: string;
  current_event_hash: string;
}

export const AUDIT_HASH_VERSION = 2;
const GENESIS_PREV_HASH = '0'.repeat(64);
const TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/* ------------------------------------------------------------------------------------ */
/* Canonical encoding                                                                    */
/* ------------------------------------------------------------------------------------ */

/**
 * Deterministic JSON: object keys sorted by code unit, no whitespace, only JSON-representable
 * values. Every field is JSON-escaped, so no field value can be confused with a separator.
 */
export function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return JSON.stringify(value);
    case 'number':
      if (!Number.isFinite(value)) throw new Error('AUDIT_ENCODING_ERROR: non-finite number.');
      return JSON.stringify(value);
    case 'object': {
      if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
      const entries = Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
    }
    default:
      throw new Error(`AUDIT_ENCODING_ERROR: unsupported value type ${typeof value}.`);
  }
}

export function normaliseTimestamp(ts?: string): string {
  const iso = new Date(ts ?? Date.now()).toISOString();
  if (!TIMESTAMP_RE.test(iso)) throw new Error('AUDIT_ENCODING_ERROR: invalid timestamp.');
  return iso;
}

export interface HashableAuditFields {
  prevEventHash: string;
  eventId: string;
  licenceId: string;
  licenceNumber: string;
  registrationRef: string;
  eventType: string;
  actorIdentity: string;
  actorRole: string;
  utcTimestamp: string;
  metadataJson: string;
}

export function computeAuditEventHash(f: HashableAuditFields, hashVersion = AUDIT_HASH_VERSION): string {
  if (hashVersion !== AUDIT_HASH_VERSION) throw new Error(`AUDIT_ENCODING_ERROR: unknown hash version ${hashVersion}.`);
  const canonical = canonicalJson({
    v: hashVersion,
    prev: f.prevEventHash,
    id: f.eventId,
    licence_id: f.licenceId,
    licence_number: f.licenceNumber,
    registration_ref: f.registrationRef,
    type: f.eventType,
    actor: f.actorIdentity,
    role: f.actorRole,
    ts: f.utcTimestamp,
    metadata: f.metadataJson,
  });
  return crypto.createHash('sha256').update(`TCMC-AUDIT-EVENT-v${hashVersion}\n${canonical}`, 'utf8').digest('hex');
}

const SECRET_KEY_RE = /(pass(word|phrase)?|secret|private[_-]?key|p12|pkcs12|credential)/i;

function assertNoSecrets(metadata: Record<string, unknown>): void {
  const json = JSON.stringify(metadata);
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(json)) {
    throw new Error('AUDIT_POLICY_VIOLATION: audit metadata must never contain key material.');
  }
  const scan = (v: unknown): void => {
    if (v && typeof v === 'object') {
      for (const [k, child] of Object.entries(v as Record<string, unknown>)) {
        if (SECRET_KEY_RE.test(k)) throw new Error(`AUDIT_POLICY_VIOLATION: forbidden metadata key "${k}".`);
        scan(child);
      }
    }
  };
  scan(metadata);
}

/* ------------------------------------------------------------------------------------ */
/* Vault (independent write-once backups)                                                */
/* ------------------------------------------------------------------------------------ */

function vaultDirs() {
  const root = LICENCE_CONFIG.auditVaultDir;
  return {
    root,
    events: path.join(root, 'events'),
    checkpoints: path.join(root, 'checkpoints'),
    anchors: path.join(root, 'anchors'),
    evidence: path.join(root, 'evidence'),
  };
}

export function ensureAuditVault(): void {
  const d = vaultDirs();
  for (const dir of [d.root, d.events, d.checkpoints, d.anchors, d.evidence]) ensurePrivateDir(dir);
}

const backupFailures: Array<{ seq: number; reason: string }> = [];
export function getBackupFailures(): ReadonlyArray<{ seq: number; reason: string }> {
  return backupFailures;
}

function backupPathFor(row: Pick<LicenceAuditEventRow, 'seq_no' | 'event_id' | 'utc_timestamp'>): string {
  const d = vaultDirs();
  const month = row.utc_timestamp.slice(0, 7);
  return path.join(d.events, month, `${String(row.seq_no).padStart(10, '0')}_${row.event_id}.json`);
}

interface BackupRecord {
  backup_format: 1;
  backup_created_at: string;
  event: LicenceAuditEventRow;
}

/** Writes one event to its own write-once file. Never overwrites; conflicts are reported. */
export function writeEventBackup(row: LicenceAuditEventRow): 'written' | 'exists-identical' | 'conflict' | 'failed' {
  try {
    ensureAuditVault();
    const file = backupPathFor(row);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const record: BackupRecord = {
      backup_format: 1,
      backup_created_at: new Date().toISOString(),
      event: row,
    };
    try {
      fs.writeFileSync(file, JSON.stringify(record), { flag: 'wx', mode: 0o444 });
      return 'written';
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      const existing = JSON.parse(fs.readFileSync(file, 'utf8')) as BackupRecord;
      if (existing.event?.current_event_hash === row.current_event_hash) return 'exists-identical';
      backupFailures.push({ seq: row.seq_no, reason: 'BACKUP_CONFLICT' });
      return 'conflict';
    }
  } catch (err) {
    backupFailures.push({ seq: row.seq_no, reason: err instanceof Error ? err.message.split('\n')[0] : 'unknown' });
    console.error(`[audit-backup] failed to back up event seq=${row.seq_no}`);
    return 'failed';
  }
}

/* ------------------------------------------------------------------------------------ */
/* Append                                                                                */
/* ------------------------------------------------------------------------------------ */

export function appendAuditEvent(params: {
  licenceId: string;
  licenceNumber: string;
  registrationRef: string;
  eventType: LicenceAuditEventType;
  actorIdentity: string;
  actorRole: string;
  metadata: Record<string, unknown>;
  utcTimestamp?: string;
}): LicenceAuditEventRow {
  assertNoSecrets(params.metadata);
  return runInTransaction(() => {
    const db = getDb();
    const last = db
      .prepare('SELECT current_event_hash FROM licence_audit_events ORDER BY seq_no DESC LIMIT 1')
      .get() as { current_event_hash: string } | undefined;
    const prevEventHash = last?.current_event_hash ?? GENESIS_PREV_HASH;
    const eventId = `evt-${crypto.randomUUID()}`;
    const utcTimestamp = normaliseTimestamp(params.utcTimestamp);
    const metadataJson = canonicalJson(params.metadata);
    const currentEventHash = computeAuditEventHash({
      prevEventHash,
      eventId,
      licenceId: params.licenceId,
      licenceNumber: params.licenceNumber,
      registrationRef: params.registrationRef,
      eventType: params.eventType,
      actorIdentity: params.actorIdentity,
      actorRole: params.actorRole,
      utcTimestamp,
      metadataJson,
    });
    db.prepare(
      `INSERT INTO licence_audit_events (
        event_id, licence_id, licence_number, registration_ref, event_type, actor_identity,
        actor_role, utc_timestamp, metadata_json, hash_version, prev_event_hash, current_event_hash
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      eventId,
      params.licenceId,
      params.licenceNumber,
      params.registrationRef,
      params.eventType,
      params.actorIdentity,
      params.actorRole,
      utcTimestamp,
      metadataJson,
      AUDIT_HASH_VERSION,
      prevEventHash,
      currentEventHash,
    );
    const row = db
      .prepare('SELECT * FROM licence_audit_events WHERE event_id = ?')
      .get(eventId) as unknown as LicenceAuditEventRow;
    // The independent backup is written only after the database transaction has committed, so a
    // rolled-back transaction can never leave a backup of an event that does not exist.
    onCommit(() => {
      writeEventBackup({ ...row });
      void replicateEventToExternalWorm({ ...row }).then((res) => {
        if (res.configured && !res.ok) {
          console.error(`[audit-worm] replication failed for seq=${row.seq_no}: ${res.error}`);
        }
      });
    });
    return { ...row };
  });
}

/* ------------------------------------------------------------------------------------ */
/* Chain verification                                                                    */
/* ------------------------------------------------------------------------------------ */

export interface IntegrityIssue {
  code: string;
  seq?: number;
  eventId?: string;
  detail: string;
}

function verifyRowSelfConsistency(row: LicenceAuditEventRow): IntegrityIssue[] {
  const issues: IntegrityIssue[] = [];
  if (!TIMESTAMP_RE.test(row.utc_timestamp)) {
    issues.push({ code: 'BAD_TIMESTAMP', seq: row.seq_no, eventId: row.event_id, detail: 'Timestamp is not canonical UTC.' });
  }
  try {
    const parsed = JSON.parse(row.metadata_json);
    if (canonicalJson(parsed) !== row.metadata_json) {
      issues.push({ code: 'NON_CANONICAL_METADATA', seq: row.seq_no, eventId: row.event_id, detail: 'Metadata is not in canonical form.' });
    }
  } catch {
    issues.push({ code: 'CORRUPT_METADATA', seq: row.seq_no, eventId: row.event_id, detail: 'Metadata is not valid JSON.' });
  }
  try {
    const recomputed = computeAuditEventHash(
      {
        prevEventHash: row.prev_event_hash,
        eventId: row.event_id,
        licenceId: row.licence_id,
        licenceNumber: row.licence_number,
        registrationRef: row.registration_ref,
        eventType: row.event_type,
        actorIdentity: row.actor_identity,
        actorRole: row.actor_role,
        utcTimestamp: row.utc_timestamp,
        metadataJson: row.metadata_json,
      },
      row.hash_version,
    );
    if (recomputed !== row.current_event_hash) {
      issues.push({
        code: 'HASH_MISMATCH',
        seq: row.seq_no,
        eventId: row.event_id,
        detail: 'Recomputed SHA-256 does not match the stored event hash (record altered).',
      });
    }
  } catch (err) {
    issues.push({ code: 'HASH_ERROR', seq: row.seq_no, eventId: row.event_id, detail: err instanceof Error ? err.message : 'hash error' });
  }
  return issues;
}

function readAllEventRows(): LicenceAuditEventRow[] {
  return getDb().prepare('SELECT * FROM licence_audit_events ORDER BY seq_no ASC').all() as unknown as LicenceAuditEventRow[];
}

export function scanDatabaseChain(rows: LicenceAuditEventRow[] = readAllEventRows()): IntegrityIssue[] {
  const issues: IntegrityIssue[] = [];
  let expectedPrev = GENESIS_PREV_HASH;
  let expectedSeq = rows.length > 0 ? 1 : 0;
  for (const row of rows) {
    if (row.seq_no !== expectedSeq) {
      issues.push({
        code: row.seq_no > expectedSeq ? 'MISSING_EVENTS' : 'REORDERED_OR_DUPLICATE_SEQUENCE',
        seq: row.seq_no,
        eventId: row.event_id,
        detail: `Expected sequence ${expectedSeq} but found ${row.seq_no}.`,
      });
      expectedSeq = row.seq_no;
    }
    if (row.prev_event_hash !== expectedPrev) {
      issues.push({
        code: 'BROKEN_LINK',
        seq: row.seq_no,
        eventId: row.event_id,
        detail: 'Previous-event hash does not match the preceding event (inserted, removed or reordered event).',
      });
    }
    issues.push(...verifyRowSelfConsistency(row));
    expectedPrev = row.current_event_hash;
    expectedSeq += 1;
  }
  return issues;
}

export interface AuditChainVerificationResult {
  valid: boolean;
  checkedCount: number;
  latestEventHash: string;
  brokenAtEventId?: string;
  reason?: string;
}

/** Fast database-only chain check (used on read paths). The full report is verifyAuditIntegrity(). */
export function verifyAuditChain(licenceId?: string): AuditChainVerificationResult {
  const rows = readAllEventRows();
  const issues = scanDatabaseChain(rows);
  const scoped = licenceId ? rows.filter((r) => r.licence_id === licenceId) : rows;
  const head = rows.length > 0 ? rows[rows.length - 1].current_event_hash : GENESIS_PREV_HASH;
  if (issues.length > 0) {
    return {
      valid: false,
      checkedCount: scoped.length,
      latestEventHash: head,
      brokenAtEventId: issues[0].eventId,
      reason: `${issues[0].code}: ${issues[0].detail}`,
    };
  }
  return { valid: true, checkedCount: scoped.length, latestEventHash: head };
}

/* ------------------------------------------------------------------------------------ */
/* Checkpoints & external anchors                                                        */
/* ------------------------------------------------------------------------------------ */

function anchorKey(): Buffer {
  const configured = LICENCE_CONFIG.auditAnchorKey;
  if (configured) return Buffer.from(configured, 'utf8');
  if (isProductionMode()) throw new Error('AUDIT_CONFIG_MISSING: AUDIT_ANCHOR_KEY is required in production.');
  // Development-only key file kept inside the vault (outside the database).
  ensureAuditVault();
  const keyFile = path.join(vaultDirs().root, '.dev-anchor-key');
  if (!fs.existsSync(keyFile)) {
    try {
      fs.writeFileSync(keyFile, crypto.randomBytes(32).toString('base64url'), { flag: 'wx', mode: 0o600 });
      restrictToCurrentUser(keyFile);
    } catch {
      // another process created it first
    }
  }
  return Buffer.from(fs.readFileSync(keyFile, 'utf8').trim(), 'utf8');
}

export interface CheckpointRecord {
  seq_no: number;
  head_hash: string;
  created_at: string;
  prev_checkpoint_hash: string;
  checkpoint_hash: string;
  checkpoint_hmac: string;
}

function computeCheckpointHash(c: Pick<CheckpointRecord, 'seq_no' | 'head_hash' | 'created_at' | 'prev_checkpoint_hash'>): string {
  return crypto
    .createHash('sha256')
    .update(
      `TCMC-AUDIT-CHECKPOINT-v1\n${canonicalJson({
        seq: c.seq_no,
        head: c.head_hash,
        at: c.created_at,
        prev: c.prev_checkpoint_hash,
      })}`,
    )
    .digest('hex');
}

function computeCheckpointHmac(checkpointHash: string): string {
  return crypto.createHmac('sha256', anchorKey()).update(checkpointHash).digest('hex');
}

function readVaultCheckpoints(): Array<{ file: string; record?: CheckpointRecord; error?: string }> {
  const dir = vaultDirs().checkpoints;
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => {
      try {
        return { file: f, record: JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as CheckpointRecord };
      } catch {
        return { file: f, error: 'unparseable' };
      }
    });
}

export function createAuditCheckpoint(actor = { identity: 'system:audit-checkpointer', role: 'Service' }): CheckpointRecord | null {
  ensureAuditVault();
  const db = getDb();
  const head = db
    .prepare('SELECT seq_no, current_event_hash FROM licence_audit_events ORDER BY seq_no DESC LIMIT 1')
    .get() as { seq_no: number; current_event_hash: string } | undefined;
  if (!head) return null;

  const vault = readVaultCheckpoints().filter((c) => c.record).map((c) => c.record as CheckpointRecord);
  const latestVault = vault.sort((a, b) => a.seq_no - b.seq_no)[vault.length - 1];
  const latestDb = db
    .prepare('SELECT * FROM audit_checkpoints ORDER BY checkpoint_id DESC LIMIT 1')
    .get() as unknown as CheckpointRecord | undefined;
  const prev = latestVault && (!latestDb || latestVault.seq_no >= latestDb.seq_no) ? latestVault : latestDb;
  if (prev && prev.seq_no === head.seq_no && prev.head_hash === head.current_event_hash) return prev;

  const created_at = normaliseTimestamp();
  const base = {
    seq_no: head.seq_no,
    head_hash: head.current_event_hash,
    created_at,
    prev_checkpoint_hash: prev?.checkpoint_hash ?? GENESIS_PREV_HASH,
  };
  const checkpoint_hash = computeCheckpointHash(base);
  const record: CheckpointRecord = { ...base, checkpoint_hash, checkpoint_hmac: computeCheckpointHmac(checkpoint_hash) };

  runInTransaction(() => {
    db.prepare(
      `INSERT INTO audit_checkpoints (seq_no, head_hash, created_at, prev_checkpoint_hash, checkpoint_hash, checkpoint_hmac)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(record.seq_no, record.head_hash, record.created_at, record.prev_checkpoint_hash, record.checkpoint_hash, record.checkpoint_hmac);
    appendAuditEvent({
      licenceId: SYSTEM_AUDIT_ID,
      licenceNumber: SYSTEM_AUDIT_ID,
      registrationRef: SYSTEM_AUDIT_ID,
      eventType: 'AUDIT_CHECKPOINT_CREATED',
      actorIdentity: actor.identity,
      actorRole: actor.role,
      metadata: { checkpointSeq: record.seq_no, checkpointHash: record.checkpoint_hash },
    });
  });

  const file = path.join(vaultDirs().checkpoints, `${String(record.seq_no).padStart(10, '0')}_${record.checkpoint_hash.slice(0, 16)}.json`);
  try {
    fs.writeFileSync(file, JSON.stringify(record), { flag: 'wx', mode: 0o444 });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
  }
  publishAnchor(record);
  return record;
}

/** Records the anchor locally and, when configured, posts an HMAC-signed anchor to an external witness. */
function publishAnchor(record: CheckpointRecord): void {
  try {
    const file = path.join(vaultDirs().anchors, 'anchors.jsonl');
    fs.appendFileSync(
      file,
      `${JSON.stringify({ seq: record.seq_no, head: record.head_hash, checkpoint: record.checkpoint_hash, hmac: record.checkpoint_hmac, at: record.created_at })}\n`,
      { mode: 0o600 },
    );
  } catch {
    // anchors are additional evidence; failure is surfaced by verification, not fatal
  }
  if (LICENCE_CONFIG.auditAnchorWebhookUrl) {
    void anchorCheckpointExternally(record, anchorKey()).then((res) => {
      if (res.configured && !res.ok) {
        console.error(`[audit-anchor] external anchor delivery failed: ${res.error}`);
      }
    });
  }
}

/** The values an operator should copy to an independent witness (e-mail, gazette, WORM store). */
export function exportAuditAnchor(): CheckpointRecord | null {
  return createAuditCheckpoint({ identity: 'system:anchor-export', role: 'Service' });
}

/* ------------------------------------------------------------------------------------ */
/* Full integrity report                                                                 */
/* ------------------------------------------------------------------------------------ */

export interface AuditIntegrityReport {
  ok: boolean;
  generatedAt: string;
  database: { events: number; headSeq: number; headHash: string; issues: IntegrityIssue[] };
  triggers: { ok: boolean; missing: string[]; weakened: string[] };
  checkpoints: { inDatabase: number; inVault: number; issues: IntegrityIssue[] };
  backups: {
    files: number;
    issues: IntegrityIssue[];
    missingInDatabase: number[];
    missingInBackup: number[];
    pendingWriteFailures: number;
  };
  summary: string[];
}

interface BackupEntry {
  file: string;
  seq: number;
  record?: BackupRecord;
  error?: string;
}

function readAllBackups(): BackupEntry[] {
  const dir = vaultDirs().events;
  const out: BackupEntry[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const month of fs.readdirSync(dir)) {
    const mdir = path.join(dir, month);
    if (!fs.statSync(mdir).isDirectory()) continue;
    for (const f of fs.readdirSync(mdir)) {
      if (!f.endsWith('.json')) continue;
      const seqFromName = Number(f.split('_')[0]);
      try {
        out.push({ file: path.join(mdir, f), seq: seqFromName, record: JSON.parse(fs.readFileSync(path.join(mdir, f), 'utf8')) as BackupRecord });
      } catch {
        out.push({ file: path.join(mdir, f), seq: seqFromName, error: 'unparseable' });
      }
    }
  }
  return out.sort((a, b) => a.seq - b.seq);
}

export function verifyAuditIntegrity(): AuditIntegrityReport {
  const db = getDb();
  const rows = readAllEventRows();
  const dbIssues = scanDatabaseChain(rows);
  const head = rows[rows.length - 1];
  const triggers = verifyProtectionTriggers();

  // --- checkpoints (database table vs. independent vault files) ---
  const cpIssues: IntegrityIssue[] = [];
  const vaultCps = readVaultCheckpoints();
  const dbCps = db.prepare('SELECT * FROM audit_checkpoints ORDER BY checkpoint_id ASC').all() as unknown as CheckpointRecord[];
  const rowBySeq = new Map(rows.map((r) => [r.seq_no, r]));
  let prevCpHash = GENESIS_PREV_HASH;
  const vaultRecords = vaultCps.filter((c) => c.record).map((c) => c.record as CheckpointRecord).sort((a, b) => a.seq_no - b.seq_no);
  for (const c of vaultCps) {
    if (!c.record) cpIssues.push({ code: 'CHECKPOINT_UNREADABLE', detail: `Checkpoint file ${c.file} is unreadable.` });
  }
  for (const cp of vaultRecords) {
    const expectedHash = computeCheckpointHash(cp);
    if (expectedHash !== cp.checkpoint_hash) {
      cpIssues.push({ code: 'CHECKPOINT_ALTERED', seq: cp.seq_no, detail: 'Checkpoint hash does not match its contents.' });
      continue;
    }
    let hmacOk = false;
    try {
      const expected = Buffer.from(computeCheckpointHmac(cp.checkpoint_hash), 'hex');
      const actual = Buffer.from(cp.checkpoint_hmac, 'hex');
      hmacOk = expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
    } catch {
      hmacOk = false;
    }
    if (!hmacOk) cpIssues.push({ code: 'CHECKPOINT_FORGED', seq: cp.seq_no, detail: 'Checkpoint HMAC is invalid (forged or wrong key).' });
    if (cp.prev_checkpoint_hash !== prevCpHash) {
      cpIssues.push({ code: 'CHECKPOINT_CHAIN_BROKEN', seq: cp.seq_no, detail: 'Checkpoint does not link to the previous checkpoint.' });
    }
    prevCpHash = cp.checkpoint_hash;
    const atSeq = rowBySeq.get(cp.seq_no);
    if (!head || head.seq_no < cp.seq_no) {
      cpIssues.push({
        code: 'DATABASE_ROLLED_BACK',
        seq: cp.seq_no,
        detail: `A checkpoint exists for sequence ${cp.seq_no} but the database ends at ${head?.seq_no ?? 0} (database replaced or truncated).`,
      });
    } else if (!atSeq || atSeq.current_event_hash !== cp.head_hash) {
      cpIssues.push({
        code: 'HISTORY_REWRITTEN',
        seq: cp.seq_no,
        detail: 'The event at a checkpointed sequence differs from the hash anchored in the checkpoint.',
      });
    }
  }
  const vaultHashes = new Set(vaultRecords.map((c) => c.checkpoint_hash));
  for (const c of dbCps) {
    if (!vaultHashes.has(c.checkpoint_hash)) {
      cpIssues.push({ code: 'CHECKPOINT_MISSING_FROM_VAULT', seq: c.seq_no, detail: 'Database checkpoint has no counterpart in the independent vault.' });
    }
  }
  const dbCpHashes = new Set(dbCps.map((c) => c.checkpoint_hash));
  for (const c of vaultRecords) {
    if (!dbCpHashes.has(c.checkpoint_hash)) {
      cpIssues.push({ code: 'CHECKPOINT_MISSING_FROM_DATABASE', seq: c.seq_no, detail: 'Vault checkpoint is absent from the database (database replaced or table altered).' });
    }
  }

  // --- backups ---
  const backupIssues: IntegrityIssue[] = [];
  const entries = readAllBackups();
  const backupBySeq = new Map<number, BackupEntry>();
  for (const e of entries) {
    if (!e.record) {
      backupIssues.push({ code: 'BACKUP_UNREADABLE', seq: e.seq, detail: `Backup file ${path.basename(e.file)} is unreadable.` });
      continue;
    }
    const ev = e.record.event;
    if (ev.seq_no !== e.seq) {
      backupIssues.push({ code: 'BACKUP_SEQUENCE_MISMATCH', seq: e.seq, detail: 'File name and event sequence disagree.' });
    }
    for (const issue of verifyRowSelfConsistency(ev)) {
      backupIssues.push({ ...issue, code: `BACKUP_${issue.code}`, detail: `Backup copy: ${issue.detail}` });
    }
    backupBySeq.set(ev.seq_no, e);
  }
  const missingInDatabase: number[] = [];
  const missingInBackup: number[] = [];
  for (const [seq, e] of backupBySeq) {
    const row = rowBySeq.get(seq);
    if (!row) missingInDatabase.push(seq);
    else if (row.current_event_hash !== e.record!.event.current_event_hash) {
      backupIssues.push({ code: 'BACKUP_DATABASE_DIVERGENCE', seq, detail: 'Database event and its independent backup differ.' });
    }
  }
  for (const row of rows) {
    if (!backupBySeq.has(row.seq_no)) missingInBackup.push(row.seq_no);
  }
  if (missingInDatabase.length) {
    backupIssues.push({ code: 'EVENTS_MISSING_IN_DATABASE', detail: `Events present in the backup vault but absent from the database: ${missingInDatabase.slice(0, 20).join(', ')}.` });
  }
  if (missingInBackup.length) {
    backupIssues.push({ code: 'EVENTS_MISSING_IN_BACKUP', detail: `Database events without an independent backup: ${missingInBackup.slice(0, 20).join(', ')}.` });
  }
  // continuity of the backup sequence itself
  const seqs = [...backupBySeq.keys()].sort((a, b) => a - b);
  for (let i = 1; i < seqs.length; i += 1) {
    if (seqs[i] !== seqs[i - 1] + 1) {
      backupIssues.push({ code: 'BACKUP_SEQUENCE_GAP', seq: seqs[i], detail: `Backup sequence jumps from ${seqs[i - 1]} to ${seqs[i]}.` });
    }
  }

  const summary: string[] = [];
  if (dbIssues.length) summary.push(`Database chain: ${dbIssues.length} issue(s), first: ${dbIssues[0].code}.`);
  if (!triggers.ok) summary.push(`Protection triggers missing/weakened: ${[...triggers.missing, ...triggers.weakened].join(', ')}.`);
  if (cpIssues.length) summary.push(`Checkpoints: ${cpIssues.length} issue(s), first: ${cpIssues[0].code}.`);
  if (backupIssues.length) summary.push(`Backups: ${backupIssues.length} issue(s), first: ${backupIssues[0].code}.`);
  const ok = dbIssues.length === 0 && triggers.ok && cpIssues.length === 0 && backupIssues.length === 0;
  if (ok) summary.push(`Audit history verified: ${rows.length} event(s), chain intact, backups and checkpoints consistent.`);

  return {
    ok,
    generatedAt: new Date().toISOString(),
    database: { events: rows.length, headSeq: head?.seq_no ?? 0, headHash: head?.current_event_hash ?? GENESIS_PREV_HASH, issues: dbIssues },
    triggers,
    checkpoints: { inDatabase: dbCps.length, inVault: vaultRecords.length, issues: cpIssues },
    backups: { files: entries.length, issues: backupIssues, missingInDatabase, missingInBackup, pendingWriteFailures: backupFailures.length },
    summary,
  };
}

/** Records that a verification was run (and its outcome) as an audit event. */
export function recordAuditVerification(actor: { identity: string; role: string }): AuditIntegrityReport {
  const report = verifyAuditIntegrity();
  const codes = new Set<string>([
    ...report.database.issues.map((i) => i.code),
    ...report.checkpoints.issues.map((i) => i.code),
    ...report.backups.issues.map((i) => i.code),
    ...(report.triggers.ok ? [] : ['TRIGGERS_MISSING_OR_WEAKENED']),
  ]);
  appendAuditEvent({
    licenceId: SYSTEM_AUDIT_ID,
    licenceNumber: SYSTEM_AUDIT_ID,
    registrationRef: SYSTEM_AUDIT_ID,
    eventType: 'AUDIT_VERIFIED',
    actorIdentity: actor.identity,
    actorRole: actor.role,
    metadata: { ok: report.ok, checkedEvents: report.database.events, issueCodes: [...codes].sort() },
  });
  return report;
}

/* ------------------------------------------------------------------------------------ */
/* Evidence preservation & restore                                                       */
/* ------------------------------------------------------------------------------------ */

/** Copies the current database file into the vault before any recovery action. */
export function snapshotDatabaseEvidence(reason: string): string {
  ensureAuditVault();
  const db = getDb();
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch {
    // best effort
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = path.join(vaultDirs().evidence, `db-${stamp}-${reason.replace(/[^a-z0-9]+/gi, '-').slice(0, 32)}.sqlite`);
  fs.copyFileSync(LICENCE_CONFIG.sqliteDbPath, target, fs.constants.COPYFILE_EXCL);
  fs.chmodSync(target, 0o444);
  return target;
}

export interface AuditRestoreResult {
  restoredSeqs: number[];
  refused: IntegrityIssue[];
  evidenceSnapshot: string;
  reportAfter: AuditIntegrityReport;
}

/**
 * Re-inserts events that are present in the independent backup but missing from the database.
 * It never rewrites or removes an existing row: if surviving rows disagree with their backup the
 * restore refuses and reports (manual review is required). The original database is preserved as
 * an evidence snapshot first, and the recovery is itself recorded as an AUDIT_RESTORED event.
 */
export function restoreAuditFromBackup(actor: { identity: string; role: string }): AuditRestoreResult {
  const evidenceSnapshot = snapshotDatabaseEvidence('pre-restore');
  const db = getDb();
  const rows = readAllEventRows();
  const rowBySeq = new Map(rows.map((r) => [r.seq_no, r]));
  const entries = readAllBackups();
  const refused: IntegrityIssue[] = [];

  const usable = new Map<number, LicenceAuditEventRow>();
  for (const e of entries) {
    if (!e.record) continue;
    if (verifyRowSelfConsistency(e.record.event).length > 0) {
      refused.push({ code: 'BACKUP_INVALID', seq: e.seq, detail: 'Backup copy fails self-verification and was not used.' });
      continue;
    }
    usable.set(e.record.event.seq_no, e.record.event);
  }
  for (const [seq, ev] of usable) {
    const existing = rowBySeq.get(seq);
    if (existing && existing.current_event_hash !== ev.current_event_hash) {
      refused.push({ code: 'ROW_DIVERGES_FROM_BACKUP', seq, detail: 'A surviving database row differs from its backup; not overwritten.' });
    }
  }
  if (refused.some((r) => r.code === 'ROW_DIVERGES_FROM_BACKUP')) {
    return { restoredSeqs: [], refused, evidenceSnapshot, reportAfter: verifyAuditIntegrity() };
  }

  const toRestore = [...usable.keys()].filter((s) => !rowBySeq.has(s)).sort((a, b) => a - b);
  // The restored sequence must link correctly with the surviving neighbours.
  const merged = new Map<number, LicenceAuditEventRow>(rowBySeq);
  for (const s of toRestore) merged.set(s, usable.get(s)!);
  const ordered = [...merged.values()].sort((a, b) => a.seq_no - b.seq_no);
  const linkIssues = scanDatabaseChain(ordered);
  if (linkIssues.length > 0) {
    refused.push(...linkIssues.map((i) => ({ ...i, code: `RESTORE_WOULD_BREAK_CHAIN:${i.code}` })));
    return { restoredSeqs: [], refused, evidenceSnapshot, reportAfter: verifyAuditIntegrity() };
  }

  runInTransaction(() => {
    const ins = db.prepare(
      `INSERT INTO licence_audit_events (
        seq_no, event_id, licence_id, licence_number, registration_ref, event_type, actor_identity,
        actor_role, utc_timestamp, metadata_json, hash_version, prev_event_hash, current_event_hash
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const s of toRestore) {
      const ev = usable.get(s)!;
      ins.run(ev.seq_no, ev.event_id, ev.licence_id, ev.licence_number, ev.registration_ref, ev.event_type, ev.actor_identity, ev.actor_role, ev.utc_timestamp, ev.metadata_json, ev.hash_version, ev.prev_event_hash, ev.current_event_hash);
    }
    appendAuditEvent({
      licenceId: SYSTEM_AUDIT_ID,
      licenceNumber: SYSTEM_AUDIT_ID,
      registrationRef: SYSTEM_AUDIT_ID,
      eventType: 'AUDIT_RESTORED',
      actorIdentity: actor.identity,
      actorRole: actor.role,
      metadata: { restoredSeqs: toRestore, evidenceSnapshot: path.basename(evidenceSnapshot) },
    });
  });
  return { restoredSeqs: toRestore, refused, evidenceSnapshot, reportAfter: verifyAuditIntegrity() };
}

/** Writes backups for database events that have none (e.g. a crash between COMMIT and backup). */
export function backfillMissingBackups(): number {
  const rows = readAllEventRows();
  const existing = new Set(readAllBackups().filter((e) => e.record).map((e) => e.seq));
  let written = 0;
  for (const row of rows) {
    if (!existing.has(row.seq_no) && writeEventBackup(row) === 'written') written += 1;
  }
  return written;
}

/* ------------------------------------------------------------------------------------ */
/* Read API                                                                              */
/* ------------------------------------------------------------------------------------ */

export function getLicenceAuditHistory(licenceId: string): Array<{
  eventId: string;
  licenceId: string;
  licenceNumber: string;
  registrationRef: string;
  eventType: LicenceAuditEventType;
  actorIdentity: string;
  actorRole: string;
  utcTimestamp: string;
  metadata: Record<string, unknown>;
  prevEventHash: string;
  currentEventHash: string;
}> {
  const rows = getDb()
    .prepare('SELECT * FROM licence_audit_events WHERE licence_id = ? ORDER BY seq_no ASC')
    .all(licenceId) as unknown as LicenceAuditEventRow[];
  return rows.map((r) => ({
    eventId: r.event_id,
    licenceId: r.licence_id,
    licenceNumber: r.licence_number,
    registrationRef: r.registration_ref,
    eventType: r.event_type,
    actorIdentity: r.actor_identity,
    actorRole: r.actor_role,
    utcTimestamp: r.utc_timestamp,
    metadata: JSON.parse(r.metadata_json) as Record<string, unknown>,
    prevEventHash: r.prev_event_hash,
    currentEventHash: r.current_event_hash,
  }));
}

export { closeDb };
