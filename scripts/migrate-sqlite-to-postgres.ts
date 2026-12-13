/**
 * SQLite -> PostgreSQL transactional migration generator & verifier.
 *
 * Usage:
 *   node scripts/migrate-sqlite-to-postgres.ts --sqlite <path> --sql-out <output.sql>
 *
 * Guarantees:
 *  1. Validates the source SQLite SHA-256 audit hash chain BEFORE exporting (aborts if corrupted).
 *  2. Exports all tables in strict foreign-key dependency order inside a single PostgreSQL
 *     transaction, preserving exact `seq_no`, `utc_timestamp`, `metadata_json`, `prev_event_hash`,
 *     `current_event_hash`, historical `licence_versions`, and `signing_operation_logs`.
 *  3. Resets PostgreSQL BIGSERIAL sequences to `MAX(id)` so subsequent inserts continue cleanly.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { computeAuditEventHash, type LicenceAuditEventRow } from '../server/auditService.ts';

function sqlLiteral(val: unknown): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'NULL';
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
  return `'${String(val).replace(/'/g, "''")}'`;
}

export interface MigrationExportReport {
  sourceSqlitePath: string;
  outputSqlPath: string;
  auditChainValidBeforeExport: boolean;
  tableCounts: Record<string, number>;
  auditHeadSeq: number;
  auditHeadHash: string;
}

export function exportSqliteToPostgresSql(
  sqlitePath: string,
  outputSqlPath: string,
): MigrationExportReport {
  if (!fs.existsSync(sqlitePath)) {
    throw new Error(`MIGRATION_ERROR: Source SQLite database not found at ${sqlitePath}`);
  }

  const db = new DatabaseSync(sqlitePath, { readOnly: true });
  try {
    // 1. Verify source audit hash chain BEFORE migrating
    const auditRows = db
      .prepare('SELECT * FROM licence_audit_events ORDER BY seq_no ASC')
      .all() as unknown as LicenceAuditEventRow[];

    let expectedPrev = '0'.repeat(64);
    let expectedSeq = auditRows.length > 0 ? 1 : 0;
    for (const row of auditRows) {
      if (row.seq_no !== expectedSeq || row.prev_event_hash !== expectedPrev) {
        throw new Error(
          `MIGRATION_ABORTED: Source audit chain continuity broken at seq_no=${row.seq_no}.`,
        );
      }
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
        throw new Error(
          `MIGRATION_ABORTED: Source audit hash mismatch at seq_no=${row.seq_no} (${row.event_id}).`,
        );
      }
      expectedPrev = row.current_event_hash;
      expectedSeq += 1;
    }

    const lines: string[] = [
      '-- Transactional SQLite -> PostgreSQL Migration Export',
      `-- Generated UTC: ${new Date().toISOString()}`,
      `-- Verified Source Audit Events: ${auditRows.length} | Head Hash: ${expectedPrev}`,
      'BEGIN;',
      'SET search_path TO tcmc_licence, public;',
      '',
    ];

    const tableCounts: Record<string, number> = {};

    const exportTable = (
      table: string,
      orderBy: string,
      boolCols: Set<string> = new Set(),
      jsonbCols: Set<string> = new Set(),
    ) => {
      const hasTable = db
        .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(table);
      if (!hasTable) {
        tableCounts[table] = 0;
        return;
      }
      const rows = db.prepare(`SELECT * FROM ${table} ORDER BY ${orderBy}`).all() as Array<
        Record<string, unknown>
      >;
      tableCounts[table] = rows.length;
      if (rows.length === 0) return;

      const cols = Object.keys(rows[0]);
      lines.push(`-- Table: ${table} (${rows.length} rows)`);
      for (const r of rows) {
        const vals = cols.map((c) => {
          const v = r[c];
          if (boolCols.has(c)) return v ? 'TRUE' : 'FALSE';
          if (jsonbCols.has(c)) return `${sqlLiteral(v)}::jsonb`;
          return sqlLiteral(v);
        });
        lines.push(
          `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${vals.join(', ')}) ON CONFLICT DO NOTHING;`,
        );
      }
      lines.push('');
    };

    // Dependency order matching PostgreSQL foreign keys
    exportTable('licence_sequence', 'year ASC');
    exportTable('signing_certificates', 'created_at ASC');
    exportTable('signing_authorisations', 'granted_at ASC', new Set(['can_sign', 'can_manage_signers']));
    exportTable('auth_users', 'created_at ASC', new Set(['active']));
    exportTable('auth_sessions', 'issued_at ASC');
    exportTable('issuance_requests', 'created_at ASC');
    exportTable('licences', 'created_at ASC', new Set(), new Set(['owner_snapshot_json', 'pet_snapshot_json']));
    exportTable(
      'licence_versions',
      'licence_id ASC, version_number ASC',
      new Set(),
      new Set(['signature_validation_json', 'owner_snapshot_json', 'pet_snapshot_json']),
    );
    exportTable('signing_operation_logs', 'started_at ASC');
    exportTable('licence_audit_events', 'seq_no ASC');
    exportTable('audit_checkpoints', 'checkpoint_id ASC');

    // Advance BIGSERIAL sequences cleanly
    lines.push(
      `SELECT setval('tcmc_licence.licence_audit_events_seq_no_seq', COALESCE((SELECT MAX(seq_no) FROM tcmc_licence.licence_audit_events), 1), (SELECT COUNT(*) > 0 FROM tcmc_licence.licence_audit_events));`,
      `SELECT setval('tcmc_licence.audit_checkpoints_checkpoint_id_seq', COALESCE((SELECT MAX(checkpoint_id) FROM tcmc_licence.audit_checkpoints), 1), (SELECT COUNT(*) > 0 FROM tcmc_licence.audit_checkpoints));`,
      'COMMIT;',
      '',
    );

    fs.mkdirSync(path.dirname(path.resolve(outputSqlPath)), { recursive: true });
    fs.writeFileSync(outputSqlPath, lines.join('\n'), 'utf8');

    return {
      sourceSqlitePath: path.resolve(sqlitePath),
      outputSqlPath: path.resolve(outputSqlPath),
      auditChainValidBeforeExport: true,
      tableCounts,
      auditHeadSeq: auditRows.length > 0 ? auditRows[auditRows.length - 1].seq_no : 0,
      auditHeadHash: expectedPrev,
    };
  } finally {
    db.close();
  }
}

// CLI entry point
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const args = process.argv.slice(2);
  const sqliteIdx = args.indexOf('--sqlite');
  const outIdx = args.indexOf('--sql-out');
  const sqlitePath = sqliteIdx >= 0 ? args[sqliteIdx + 1] : path.resolve('server-data/db/pet_licences.sqlite');
  const outPath = outIdx >= 0 ? args[outIdx + 1] : path.resolve('server-data/postgres-migration.sql');
  const report = exportSqliteToPostgresSql(sqlitePath, outPath);
  console.log(JSON.stringify(report, null, 2));
}
