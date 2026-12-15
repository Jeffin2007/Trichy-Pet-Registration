<?php
declare(strict_types=1);

namespace Tcmc\PetLicence;

use PDO;

/**
 * Append-only SHA-256 hash-chained audit ledger with write-once off-DB vault backups.
 */
final class AuditService
{
    public const HASH_VERSION = 2;
    private const GENESIS_HASH = '0000000000000000000000000000000000000000000000000000000000000000';

    public static function canonicalJson(mixed $value): string
    {
        if (is_array($value) && !array_is_list($value)) {
            ksort($value, SORT_STRING);
            foreach ($value as $k => $v) {
                $value[$k] = self::sortRecursive($v);
            }
        }
        return json_encode($value, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
    }

    private static function sortRecursive(mixed $value): mixed
    {
        if (!is_array($value)) {
            return $value;
        }
        if (array_is_list($value)) {
            return array_map([self::class, 'sortRecursive'], $value);
        }
        ksort($value, SORT_STRING);
        foreach ($value as $k => $v) {
            $value[$k] = self::sortRecursive($v);
        }
        return $value;
    }

    public static function computeEventHash(
        string $prevHash,
        string $eventId,
        string $licenceId,
        string $licenceNumber,
        string $registrationRef,
        string $eventType,
        string $actorIdentity,
        string $actorRole,
        string $utcTimestamp,
        string $metadataJson
    ): string {
        $canonical = self::canonicalJson([
            'v' => self::HASH_VERSION,
            'prev' => $prevHash,
            'id' => $eventId,
            'licence_id' => $licenceId,
            'licence_number' => $licenceNumber,
            'registration_ref' => $registrationRef,
            'type' => $eventType,
            'actor' => $actorIdentity,
            'role' => $actorRole,
            'ts' => $utcTimestamp,
            'metadata' => $metadataJson,
        ]);
        return hash('sha256', "TCMC-AUDIT-EVENT-v2\n{$canonical}");
    }

    /**
     * Appends one hash-chained audit event inside a transaction (locking head row with FOR UPDATE).
     *
     * @param array<string, mixed> $metadata
     * @return array<string, mixed>
     */
    public static function append(
        string $licenceId,
        string $licenceNumber,
        string $registrationRef,
        string $eventType,
        string $actorIdentity,
        string $actorRole,
        array $metadata,
        ?string $utcTimestamp = null
    ): array {
        $row = Database::transaction(static function (PDO $pdo) use (
            $licenceId,
            $licenceNumber,
            $registrationRef,
            $eventType,
            $actorIdentity,
            $actorRole,
            $metadata,
            $utcTimestamp
        ): array {
            // Serialize hash-chain appends across concurrent PostgreSQL READ COMMITTED transactions
            $pdo->exec('SELECT pg_advisory_xact_lock(74202601)');
            $headStmt = $pdo->query('SELECT current_event_hash FROM audit_events ORDER BY seq DESC LIMIT 1');
            $head = $headStmt->fetch();
            $prevHash = is_array($head) ? (string)$head['current_event_hash'] : self::GENESIS_HASH;

            $eventId = 'evt-' . Security::uuidV4();
            $ts = $utcTimestamp ?? Security::utcNowIso();
            $metadataJson = self::canonicalJson($metadata);
            $currHash = self::computeEventHash(
                $prevHash,
                $eventId,
                $licenceId,
                $licenceNumber,
                $registrationRef,
                $eventType,
                $actorIdentity,
                $actorRole,
                $ts,
                $metadataJson
            );

            $ins = $pdo->prepare(
                'INSERT INTO audit_events (
                   event_id, licence_id, licence_number, registration_ref, event_type,
                   actor_identity, actor_role, utc_timestamp, metadata_json,
                   prev_event_hash, current_event_hash
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?, ?)
                 RETURNING seq'
            );
            $ins->execute([
                $eventId,
                $licenceId,
                $licenceNumber,
                $registrationRef,
                $eventType,
                $actorIdentity,
                $actorRole,
                $ts,
                $metadataJson,
                $prevHash,
                $currHash,
            ]);

            $seqRow = $ins->fetch();
            $seq = (int)($seqRow['seq'] ?? 0);
            return [
                'seq' => $seq,
                'event_id' => $eventId,
                'licence_id' => $licenceId,
                'licence_number' => $licenceNumber,
                'registration_ref' => $registrationRef,
                'event_type' => $eventType,
                'actor_identity' => $actorIdentity,
                'actor_role' => $actorRole,
                'utc_timestamp' => $ts,
                'metadata_json' => $metadataJson,
                'prev_event_hash' => $prevHash,
                'current_event_hash' => $currHash,
            ];
        });

        self::writeVaultBackup($row);
        return $row;
    }

    /** @param array<string, mixed> $row */
    private static function writeVaultBackup(array $row): void
    {
        try {
            $month = substr((string)$row['utc_timestamp'], 0, 7);
            $dir = Config::auditVaultDir() . "/events/{$month}";
            if (!is_dir($dir)) {
                mkdir($dir, 0700, true);
            }
            $file = sprintf('%s/%010d_%s.json', $dir, (int)$row['seq'], $row['event_id']);
            $fh = @fopen($file, 'xb');
            if ($fh !== false) {
                fwrite($fh, json_encode([
                    'backup_format' => 1,
                    'backup_created_at' => Security::utcNowIso(),
                    'event' => $row,
                ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
                fflush($fh);
                fclose($fh);
                @chmod($file, 0440);
            }
        } catch (\Throwable $e) {
            error_log('[tcmc-audit-vault] Backup write failed for seq ' . ($row['seq'] ?? '?'));
        }
    }

    /**
     * Verifies continuity and SHA-256 integrity across the entire audit ledger.
     *
     * @return array<string, mixed>
     */
    public static function verifyChain(): array
    {
        $rows = Database::pdo()
            ->query('SELECT * FROM audit_events ORDER BY seq ASC')
            ->fetchAll();

        $expectedPrev = self::GENESIS_HASH;
        $expectedSeq = count($rows) > 0 ? 1 : 0;
        $issues = [];

        foreach ($rows as $row) {
            $seq = (int)$row['seq'];
            if ($seq !== $expectedSeq) {
                $issues[] = ['code' => 'MISSING_OR_REORDERED_SEQ', 'seq' => $seq, 'expected' => $expectedSeq];
                $expectedSeq = $seq;
            }
            if ((string)$row['prev_event_hash'] !== $expectedPrev) {
                $issues[] = ['code' => 'BROKEN_LINK', 'seq' => $seq, 'eventId' => $row['event_id']];
            }
            $metaDecoded = json_decode((string)$row['metadata_json'], true);
            $canonicalMeta = is_array($metaDecoded) ? self::canonicalJson($metaDecoded) : (string)$row['metadata_json'];
            $recomputed = self::computeEventHash(
                (string)$row['prev_event_hash'],
                (string)$row['event_id'],
                (string)$row['licence_id'],
                (string)$row['licence_number'],
                (string)$row['registration_ref'],
                (string)$row['event_type'],
                (string)$row['actor_identity'],
                (string)$row['actor_role'],
                (string)$row['utc_timestamp'],
                $canonicalMeta
            );
            if (!hash_equals($recomputed, (string)$row['current_event_hash'])) {
                $issues[] = ['code' => 'HASH_MISMATCH', 'seq' => $seq, 'eventId' => $row['event_id']];
            }
            $expectedPrev = (string)$row['current_event_hash'];
            $expectedSeq++;
        }

        return [
            'ok' => count($issues) === 0,
            'checkedEvents' => count($rows),
            'headHash' => $expectedPrev,
            'issues' => $issues,
            'verifiedAt' => Security::utcNowIso(),
        ];
    }
}
