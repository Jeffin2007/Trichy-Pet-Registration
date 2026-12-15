<?php
declare(strict_types=1);

namespace Tcmc\PetLicence\Controllers;

use PDO;
use Tcmc\PetLicence\AuditService;
use Tcmc\PetLicence\AuthService;
use Tcmc\PetLicence\CertificateRenderer;
use Tcmc\PetLicence\Config;
use Tcmc\PetLicence\Database;
use Tcmc\PetLicence\RateLimiter;
use Tcmc\PetLicence\Rbac;
use Tcmc\PetLicence\Security;
use Tcmc\PetLicence\StorageService;

final class LicenceController
{
    private static function computeEffectiveStatus(string $storedStatus, string $expiresAt): string
    {
        if ($storedStatus === 'REVOKED') {
            return 'REVOKED';
        }
        if ($storedStatus === 'SUSPENDED') {
            return 'SUSPENDED';
        }
        $expTs = strtotime($expiresAt);
        if ($expTs !== false && $expTs < time()) {
            return 'EXPIRED';
        }
        return 'ACTIVE';
    }

    private static function allocateNextLicenceNumber(int $year): string
    {
        return Database::transaction(static function (PDO $pdo) use ($year): string {
            $stmt = $pdo->prepare('SELECT last_seq FROM licence_sequence WHERE year = ? FOR UPDATE');
            $stmt->execute([$year]);
            $row = $stmt->fetch();
            $next = is_array($row) ? ((int)$row['last_seq']) + 1 : 1;
            if (is_array($row)) {
                $pdo->prepare('UPDATE licence_sequence SET last_seq = ? WHERE year = ?')->execute([$next, $year]);
            } else {
                $pdo->prepare('INSERT INTO licence_sequence (year, last_seq) VALUES (?, ?)')->execute([$year, $next]);
            }
            return sprintf('%s-%d-%06d', Config::licencePrefix(), $year, $next);
        });
    }

    /**
     * Issues (or renews if already issued) an official Pet Registration Licence upon authorised officer approval.
     *
     * @param array<string, mixed> $actor
     * @return array<string, mixed>
     */
    public static function issueForApprovedPet(
        string $petId,
        array $actor,
        string $note = '',
        string $prevStatus = 'Pending Verification',
        bool $promotePetToApproved = false
    ): array {
        Rbac::requireApprover($actor);
        $pdo = Database::pdo();

        $petStmt = $pdo->prepare(
            'SELECT p.*, u.title, u.owner_name, u.zone AS owner_zone, u.ward_no AS owner_ward,
                    u.street_name, u.door_no, u.locality_building_name, u.pin_code
             FROM pet_applications p
             INNER JOIN users u ON u.id = p.owner_id
             WHERE p.id = ? LIMIT 1'
        );
        $petStmt->execute([$petId]);
        $pet = $petStmt->fetch();
        if (!is_array($pet) || (!$promotePetToApproved && $pet['status'] !== 'Approved')) {
            Security::jsonError(403, 'Only an Approved pet registration can receive an official licence.', 'ISSUANCE_REJECTED');
        }
        Rbac::assertCanAccessPet($actor, $pet);

        // Check if licence already exists (e.g. annual renewal re-approval creates new version vN+1)
        $exStmt = $pdo->prepare('SELECT * FROM licences WHERE registration_ref = ? LIMIT 1');
        $exStmt->execute([$pet['reference_no']]);
        $existing = $exStmt->fetch();
        if (is_array($existing)) {
            if ($promotePetToApproved && $pet['status'] !== 'Approved') {
                return self::createNewVersion(
                    (string)$existing['licence_id'],
                    $actor,
                    'RENEWAL',
                    $note ?: 'Approved annual licence renewal',
                    [],
                    [],
                    null,
                    true,
                    $petId
                );
            }
            return self::formatLicenceDetail($existing, $actor);
        }

        $approvedAtIso = Security::utcNowIso();
        $approvedAtSql = $approvedAtIso;
        $expiresAtIso = gmdate('Y-m-d\TH:i:s.000\Z', strtotime('+1 year'));
        $expiresAtSql = $expiresAtIso;

        $licenceId = 'lic-' . Security::uuidV4();
        $licenceNumber = self::allocateNextLicenceNumber((int)gmdate('Y'));
        $approvalReference = 'APR-' . gmdate('Y') . '-' . strtoupper(substr(hash('sha256', "{$pet['reference_no']}|{$actor['id']}|{$approvedAtIso}"), 0, 10));
        $designation = trim((string)($actor['designation'] ?? '')) ?: 'Veterinary Officer';
        $actorIdent = "{$actor['owner_name']} ({$actor['id']})";

        // Load pet photograph data URL if present in private attachments
        $photoDataUrl = null;
        $phStmt = $pdo->prepare("SELECT storage_relpath, sha256_hex, mime_type, file_size FROM pet_attachments WHERE pet_id = ? AND doc_type = 'petPhoto' ORDER BY uploaded_at DESC LIMIT 1");
        $phStmt->execute([$petId]);
        $phRow = $phStmt->fetch();
        if (is_array($phRow)) {
            try {
                $phBytes = StorageService::readVerifiedFile((string)$phRow['storage_relpath'], (string)$phRow['sha256_hex'], (int)$phRow['file_size']);
                $photoDataUrl = 'data:' . $phRow['mime_type'] . ';base64,' . base64_encode($phBytes);
            } catch (\Throwable) {
                $photoDataUrl = null;
            }
        }

        $petSnapshot = [
            'petId' => $pet['id'],
            'petName' => $pet['pet_name'],
            'species' => $pet['species'],
            'breed' => $pet['breed'],
            'gender' => $pet['sex'],
            'ageYears' => $pet['age_years'],
            'ageMonths' => $pet['age_months'],
            'colour' => $pet['colour'],
            'identificationMark' => $pet['identification_mark'] ?: 'None recorded',
            'microchipNumber' => ($pet['is_microchipped'] === 'Yes' && $pet['microchip_number'] !== '') ? $pet['microchip_number'] : null,
            'photoDataUrl' => $photoDataUrl,
        ];
        $ownerSnapshot = [
            'ownerId' => $pet['owner_id'],
            'fullName' => trim("{$pet['title']}. {$pet['owner_name']}"),
            'doorNo' => $pet['door_no'],
            'locality' => $pet['locality_building_name'],
            'streetName' => $pet['street_name'],
            'zone' => $pet['owner_zone'],
            'wardNo' => $pet['owner_ward'],
            'pinCode' => $pet['pin_code'],
            'city' => 'Tiruchirappalli',
            'state' => 'Tamil Nadu',
        ];

        // 1. Reserve slot (RESERVED) and record OFFICER_APPROVAL_RECORDED BEFORE generating PDFs
        $requestId = 'req-' . Security::uuidV4();
        try {
            $pdo->prepare(
                'INSERT INTO issuance_requests (request_id, slot_key, action, licence_id, licence_number, registration_ref, target_version, state, actor_id)
                 VALUES (?, ?, \'INITIAL_ISSUE\', ?, ?, ?, 1, \'RESERVED\', ?)'
            )->execute([$requestId, 'ISSUE:' . $pet['reference_no'], $licenceId, $licenceNumber, $pet['reference_no'], $actor['id']]);
        } catch (\PDOException $e) {
            if ($e->getCode() === '23505') {
                Security::jsonError(409, 'This licence is already being issued or was already committed. Please refresh.', 'ISSUANCE_IN_PROGRESS');
            }
            throw $e;
        }

        $approvalEvt = AuditService::append(
            $licenceId,
            $licenceNumber,
            (string)$pet['reference_no'],
            'OFFICER_APPROVAL_RECORDED',
            $actorIdent,
            (string)$actor['role'],
            [
                'applicationId' => $pet['reference_no'],
                'approvalReference' => $approvalReference,
                'officerId' => $actor['id'],
                'officerName' => $actor['owner_name'],
                'officerDesignation' => $designation,
                'decision' => 'APPROVED',
                'previousApplicationStatus' => $prevStatus,
                'newApplicationStatus' => 'Approved',
                'documentVersion' => 1,
                'note' => $note,
            ],
            $approvedAtIso
        );

        // 2. Render PDFs and store write-once
        $verificationToken = rtrim(strtr(base64_encode(random_bytes(24)), '+/', '-_'), '=');
        $verificationUrl = Config::appBaseUrl() . '/?verifyToken=' . rawurlencode($verificationToken);

        try {
            $pdfBytes = CertificateRenderer::renderPdfBytes([
                'licenceNumber' => $licenceNumber,
                'registrationRef' => $pet['reference_no'],
                'issueDateIso' => $approvedAtIso,
                'expiryDateIso' => $expiresAtIso,
                'approvalDateIso' => $approvedAtIso,
                'approvalReference' => $approvalReference,
                'status' => 'ACTIVE',
                'officerName' => $actor['owner_name'],
                'officerDesignation' => $designation,
                'verificationUrl' => $verificationUrl,
                'pet' => $petSnapshot,
                'owner' => $ownerSnapshot,
            ]);

            $storedOfficial = StorageService::storeImmutableLicencePdf($licenceNumber, 1, 'official', $pdfBytes);
            $storedPrint = StorageService::storeImmutableLicencePdf($licenceNumber, 1, 'print-ready', $pdfBytes);
        } catch (\Throwable $e) {
            $pdo->prepare("UPDATE issuance_requests SET state = 'FAILED', failure_reason = ? WHERE request_id = ?")
                ->execute([substr($e->getMessage(), 0, 180), $requestId]);
            AuditService::append(
                $licenceId,
                $licenceNumber,
                (string)$pet['reference_no'],
                'ISSUANCE_FAILED',
                $actorIdent,
                (string)$actor['role'],
                ['versionNumber' => 1, 'reason' => substr($e->getMessage(), 0, 120)]
            );
            Security::jsonError(500, 'Failed to generate or store the official licence PDF.', 'ISSUANCE_FAILED');
        }

        // 3. Atomically commit licence, version v1, and (if promoted via review) pet_applications = Approved
        $validUntilDate = substr($expiresAtIso, 0, 10);
        Database::transaction(static function (PDO $pdo) use (
            $licenceId,
            $licenceNumber,
            $pet,
            $note,
            $approvedAtSql,
            $expiresAtSql,
            $validUntilDate,
            $promotePetToApproved,
            $actor,
            $designation,
            $ownerSnapshot,
            $petSnapshot,
            $approvalReference,
            $approvalEvt,
            $verificationToken,
            $storedOfficial,
            $storedPrint,
            $requestId
        ): void {
            if ($promotePetToApproved) {
                $pdo->prepare("UPDATE pet_applications SET status = 'Approved', review_note = ?, valid_until = ?, updated_at = NOW() WHERE id = ?")
                    ->execute([$note, $validUntilDate, $pet['id']]);
            }
            $pdo->prepare(
                'INSERT INTO licences (
                   licence_id, licence_number, registration_ref, pet_id, current_version, status, status_reason,
                   issued_at, expires_at, issuing_corporation, issuing_department,
                   approved_by_id, approved_by_name, approved_by_role, approved_by_designation,
                   owner_snapshot_json, pet_snapshot_json
                 ) VALUES (?, ?, ?, ?, 1, \'ACTIVE\', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
            )->execute([
                $licenceId,
                $licenceNumber,
                $pet['reference_no'],
                $pet['id'],
                $note ?: 'Approved by authorised municipal officer',
                $approvedAtSql,
                $expiresAtSql,
                Config::corporationName(),
                Config::departmentName(),
                $actor['id'],
                $actor['owner_name'],
                $actor['role'],
                $designation,
                json_encode($ownerSnapshot, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
                json_encode($petSnapshot, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
            ]);

            $pdo->prepare(
                'INSERT INTO licence_versions (
                   version_id, licence_id, licence_number, version_number, issuance_model, lifecycle_action,
                   action_reason, previous_version_id, approval_reference, approval_event_id,
                   issuing_actor_id, issuing_actor_role, verification_token,
                   pdf_sha256, print_pdf_sha256, pdf_bytes, print_pdf_bytes, pdf_relpath, print_pdf_relpath,
                   approved_by_name, approved_by_designation, approved_at, issued_at_snapshot, expires_at_snapshot,
                   owner_snapshot_json, pet_snapshot_json
                 ) VALUES (?, ?, ?, 1, \'OFFICER_APPROVAL\', \'INITIAL_ISSUE\', ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
            )->execute([
                'ver-' . Security::uuidV4(),
                $licenceId,
                $licenceNumber,
                $note ?: 'Initial municipal approval and licence issuance',
                $approvalReference,
                $approvalEvt['event_id'],
                $actor['id'],
                $actor['role'],
                $verificationToken,
                $storedOfficial['sha256'],
                $storedPrint['sha256'],
                $storedOfficial['byteLength'],
                $storedPrint['byteLength'],
                $storedOfficial['relPath'],
                $storedPrint['relPath'],
                $actor['owner_name'],
                $designation,
                $approvedAtSql,
                $approvedAtSql,
                $expiresAtSql,
                json_encode($ownerSnapshot, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
                json_encode($petSnapshot, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
            ]);

            $pdo->prepare("UPDATE issuance_requests SET state = 'COMMITTED' WHERE request_id = ?")->execute([$requestId]);
        });

        AuditService::append(
            $licenceId,
            $licenceNumber,
            (string)$pet['reference_no'],
            'LICENCE_ISSUED',
            $actorIdent,
            (string)$actor['role'],
            [
                'versionNumber' => 1,
                'approvalReference' => $approvalReference,
                'approvalEventId' => $approvalEvt['event_id'],
                'pdfSha256' => $storedOfficial['sha256'],
            ]
        );

        $rowStmt = $pdo->prepare('SELECT * FROM licences WHERE licence_id = ? LIMIT 1');
        $rowStmt->execute([$licenceId]);
        return self::formatLicenceDetail($rowStmt->fetch(), $actor);
    }

    /**
     * Atomically updates licences.owner_snapshot_json inside the ownership-transfer transaction
     * so RBAC (Rbac::assertCanAccessLicence) immediately revokes old-owner/old-zone access.
     */
    public static function syncTransferredOwnerSnapshotInTx(PDO $pdo, string $petId, string $newOwnerId): void
    {
        $licStmt = $pdo->prepare('SELECT licence_id FROM licences WHERE pet_id = ? LIMIT 1 FOR UPDATE');
        $licStmt->execute([$petId]);
        $lic = $licStmt->fetch();
        if (!is_array($lic)) {
            return;
        }
        $uStmt = $pdo->prepare('SELECT * FROM users WHERE id = ? LIMIT 1');
        $uStmt->execute([$newOwnerId]);
        $owner = $uStmt->fetch();
        if (!is_array($owner)) {
            return;
        }
        $newSnapshot = [
            'ownerId' => $owner['id'],
            'fullName' => trim("{$owner['title']}. {$owner['owner_name']}"),
            'doorNo' => $owner['door_no'],
            'locality' => $owner['locality_building_name'],
            'streetName' => $owner['street_name'],
            'zone' => $owner['zone'],
            'wardNo' => $owner['ward_no'],
            'pinCode' => $owner['pin_code'],
            'city' => 'Tiruchirappalli',
            'state' => 'Tamil Nadu',
        ];
        $pdo->prepare('UPDATE licences SET owner_snapshot_json = ?::jsonb WHERE licence_id = ?')
            ->execute([json_encode($newSnapshot, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $lic['licence_id']]);
    }

    /** @param array<string, mixed> $actor */
    public static function amendOwnerAfterTransfer(string $petId, array $actor, string $reason): void
    {
        $pdo = Database::pdo();
        $stmt = $pdo->prepare('SELECT licence_id FROM licences WHERE pet_id = ? LIMIT 1');
        $stmt->execute([$petId]);
        $row = $stmt->fetch();
        if (!is_array($row)) {
            return;
        }
        $licStmt = $pdo->prepare('SELECT * FROM licences WHERE licence_id = ? LIMIT 1');
        $licStmt->execute([$row['licence_id']]);
        $lic = $licStmt->fetch();
        if (is_array($lic)) {
            AuditService::append(
                (string)$lic['licence_id'],
                (string)$lic['licence_number'],
                (string)$lic['registration_ref'],
                'LICENCE_AMENDED',
                "{$actor['owner_name']} ({$actor['id']})",
                (string)$actor['role'],
                ['reason' => $reason]
            );
        }
    }

    /** Explicit issuance endpoint: POST /api/licences/issue */
    public static function issueFromApi(): never
    {
        Security::assertSameOriginForMutation();
        $actor = AuthService::requireActor();
        Rbac::requireApprover($actor);
        RateLimiter::enforce('licence-issue', (string)$actor['id'], 20, 60);

        $body = Security::readJsonBody();
        $petId = trim((string)($body['petId'] ?? ''));
        $regRef = trim((string)($body['registrationRef'] ?? ''));
        $note = trim((string)($body['approvalNote'] ?? ''));

        $pdo = Database::pdo();
        if ($petId !== '') {
            $stmt = $pdo->prepare('SELECT * FROM pet_applications WHERE id = ? LIMIT 1');
            $stmt->execute([$petId]);
        } elseif ($regRef !== '') {
            $stmt = $pdo->prepare('SELECT * FROM pet_applications WHERE reference_no = ? LIMIT 1');
            $stmt->execute([$regRef]);
        } else {
            Security::jsonError(400, 'Provide petId or registrationRef.', 'BAD_REQUEST');
        }
        $pet = $stmt->fetch();
        if (!is_array($pet)) {
            Security::jsonError(404, 'Pet registration record not found.', 'PET_NOT_FOUND');
        }
        Rbac::assertCanAccessPet($actor, $pet);
        if ($pet['status'] !== 'Approved') {
            Security::jsonError(403, 'Only an Approved registration can receive an official licence.', 'ISSUANCE_REJECTED');
        }

        $detail = self::issueForApprovedPet((string)$pet['id'], $actor, $note, (string)$pet['status']);
        Security::json(201, $detail);
    }

    /** GET /api/licences/{id} */
    public static function getById(string $licenceId): never
    {
        $actor = AuthService::requireActor();
        $stmt = Database::pdo()->prepare('SELECT * FROM licences WHERE licence_id = ? LIMIT 1');
        $stmt->execute([$licenceId]);
        $row = $stmt->fetch();
        if (!is_array($row)) {
            Security::jsonError(404, 'Licence not found.', 'LICENCE_NOT_FOUND');
        }
        Rbac::assertCanAccessLicence($actor, $row);
        Security::json(200, self::formatLicenceDetail($row, $actor));
    }

    /** POST /api/licences/{id}/amend — creates version vN+1 preserving all historical versions. */
    public static function amend(string $licenceId): never
    {
        Security::assertSameOriginForMutation();
        $actor = AuthService::requireActor();
        Rbac::requireApprover($actor);
        RateLimiter::enforce('licence-amend', (string)$actor['id'], 20, 60);

        $body = Security::readJsonBody();
        $reason = trim((string)($body['reason'] ?? ''));
        if ($reason === '') {
            Security::jsonError(400, 'An amendment reason is required.', 'BAD_REQUEST');
        }
        $petUpdates = is_array($body['petUpdates'] ?? null) ? $body['petUpdates'] : [];
        $ownerUpdates = is_array($body['ownerUpdates'] ?? null) ? $body['ownerUpdates'] : [];

        $detail = self::createNewVersion($licenceId, $actor, 'AMENDMENT', $reason, $petUpdates, $ownerUpdates, null);
        Security::json(200, $detail);
    }

    /** POST /api/licences/{id}/renew — creates renewed version vN+1 preserving all historical versions. */
    public static function renew(string $licenceId): never
    {
        Security::assertSameOriginForMutation();
        $actor = AuthService::requireActor();
        Rbac::requireApprover($actor);
        RateLimiter::enforce('licence-renew', (string)$actor['id'], 20, 60);

        $body = Security::readJsonBody();
        $reason = trim((string)($body['reason'] ?? 'Annual renewal approved'));
        $newExpiryIso = isset($body['newExpiryDateIso']) ? trim((string)$body['newExpiryDateIso']) : null;

        $detail = self::createNewVersion($licenceId, $actor, 'RENEWAL', $reason, [], [], $newExpiryIso ?: null);
        Security::json(200, $detail);
    }

    /**
     * Shared atomic version-creation workflow for AMENDMENT and RENEWAL.
     * Preserves all previous signed/official PDFs and versions untouched.
     *
     * @param array<string, mixed> $actor
     * @param array<string, mixed> $petUpdates
     * @param array<string, mixed> $ownerUpdates
     * @return array<string, mixed>
     */
    private static function createNewVersion(
        string $licenceId,
        array $actor,
        string $action,
        string $reason,
        array $petUpdates,
        array $ownerUpdates,
        ?string $newExpiryIso,
        bool $promotePetToApproved = false,
        ?string $petIdToPromote = null
    ): array {
        $pdo = Database::pdo();
        $lStmt = $pdo->prepare('SELECT * FROM licences WHERE licence_id = ? LIMIT 1');
        $lStmt->execute([$licenceId]);
        $lic = $lStmt->fetch();
        if (!is_array($lic)) {
            Security::jsonError(404, 'Licence not found.', 'LICENCE_NOT_FOUND');
        }
        Rbac::assertCanAccessLicence($actor, $lic);
        if ($lic['status'] === 'REVOKED') {
            Security::jsonError(409, 'A revoked licence cannot be amended or renewed.', 'REVOCATION_PERMANENT');
        }

        $prevStmt = $pdo->prepare('SELECT * FROM licence_versions WHERE licence_id = ? AND version_number = ? LIMIT 1');
        $prevStmt->execute([$licenceId, (int)$lic['current_version']]);
        $prevVer = $prevStmt->fetch();
        if (!is_array($prevVer)) {
            Security::jsonError(500, 'Current licence version record is missing.', 'VERSION_NOT_FOUND');
        }

        $nextVersion = ((int)$lic['current_version']) + 1;
        $approvedAtIso = Security::utcNowIso();
        $approvedAtSql = $approvedAtIso;

        if ($action === 'RENEWAL') {
            $expTs = $newExpiryIso ? strtotime($newExpiryIso) : strtotime('+1 year');
            if ($expTs === false || $expTs <= time()) {
                $expTs = strtotime('+1 year');
            }
            $expiresAtIso = gmdate('Y-m-d\TH:i:s.000\Z', $expTs);
            $expiresAtSql = $expiresAtIso;
        } else {
            $expiresAtSql = (string)$lic['expires_at'];
            $expiresAtIso = gmdate('Y-m-d\TH:i:s.000\Z', strtotime($expiresAtSql) ?: strtotime('+1 year'));
        }

        $petSnapshot = json_decode((string)$lic['pet_snapshot_json'], true) ?: [];
        $ownerSnapshot = json_decode((string)$lic['owner_snapshot_json'], true) ?: [];
        foreach (['petName', 'breed', 'colour', 'identificationMark', 'microchipNumber', 'ageYears', 'ageMonths'] as $k) {
            if (array_key_exists($k, $petUpdates)) {
                $petSnapshot[$k] = $petUpdates[$k];
            }
        }
        foreach (['fullName', 'doorNo', 'locality', 'streetName', 'zone', 'wardNo', 'pinCode'] as $k) {
            if (array_key_exists($k, $ownerUpdates)) {
                $ownerSnapshot[$k] = $ownerUpdates[$k];
            }
        }

        $licenceNumber = (string)$lic['licence_number'];
        $regRef = (string)$lic['registration_ref'];
        $designation = trim((string)($actor['designation'] ?? '')) ?: 'Veterinary Officer';
        $actorIdent = "{$actor['owner_name']} ({$actor['id']})";
        $approvalReference = 'APR-' . gmdate('Y') . '-' . strtoupper(substr(hash('sha256', "{$licenceNumber}|v{$nextVersion}|{$actor['id']}|{$approvedAtIso}"), 0, 10));

        // 1. Reserve slot & record OFFICER_APPROVAL_RECORDED before generating PDFs
        $requestId = 'req-' . Security::uuidV4();
        try {
            $pdo->prepare(
                'INSERT INTO issuance_requests (request_id, slot_key, action, licence_id, licence_number, registration_ref, target_version, state, actor_id)
                 VALUES (?, ?, ?, ?, ?, ?, ?, \'RESERVED\', ?)'
            )->execute([$requestId, "{$action}:{$licenceId}:v{$nextVersion}", $action, $licenceId, $licenceNumber, $regRef, $nextVersion, $actor['id']]);
        } catch (\PDOException $e) {
            if ($e->getCode() === '23505') {
                Security::jsonError(409, 'A new version of this licence is already being issued. Please refresh.', 'ISSUANCE_IN_PROGRESS');
            }
            throw $e;
        }

        $approvalEvt = AuditService::append(
            $licenceId,
            $licenceNumber,
            $regRef,
            'OFFICER_APPROVAL_RECORDED',
            $actorIdent,
            (string)$actor['role'],
            [
                'applicationId' => $regRef,
                'approvalReference' => $approvalReference,
                'officerId' => $actor['id'],
                'officerName' => $actor['owner_name'],
                'officerDesignation' => $designation,
                'decision' => $action === 'RENEWAL' ? 'RENEWED' : 'AMENDED',
                'documentVersion' => $nextVersion,
                'reason' => $reason,
            ],
            $approvedAtIso
        );

        // 2. Render new version PDFs and write-once store
        $verificationToken = rtrim(strtr(base64_encode(random_bytes(24)), '+/', '-_'), '=');
        $verificationUrl = Config::appBaseUrl() . '/?verifyToken=' . rawurlencode($verificationToken);

        try {
            $pdfBytes = CertificateRenderer::renderPdfBytes([
                'licenceNumber' => $licenceNumber,
                'registrationRef' => $regRef,
                'issueDateIso' => gmdate('Y-m-d\TH:i:s.000\Z', strtotime((string)$lic['issued_at']) ?: time()),
                'expiryDateIso' => $expiresAtIso,
                'approvalDateIso' => $approvedAtIso,
                'approvalReference' => $approvalReference,
                'status' => 'ACTIVE',
                'officerName' => $actor['owner_name'],
                'officerDesignation' => $designation,
                'verificationUrl' => $verificationUrl,
                'pet' => $petSnapshot,
                'owner' => $ownerSnapshot,
            ]);

            $storedOfficial = StorageService::storeImmutableLicencePdf($licenceNumber, $nextVersion, 'official', $pdfBytes);
            $storedPrint = StorageService::storeImmutableLicencePdf($licenceNumber, $nextVersion, 'print-ready', $pdfBytes);
        } catch (\Throwable $e) {
            $pdo->prepare("UPDATE issuance_requests SET state = 'FAILED', failure_reason = ? WHERE request_id = ?")
                ->execute([substr($e->getMessage(), 0, 180), $requestId]);
            AuditService::append(
                $licenceId,
                $licenceNumber,
                $regRef,
                'ISSUANCE_FAILED',
                $actorIdent,
                (string)$actor['role'],
                ['versionNumber' => $nextVersion, 'action' => $action, 'reason' => substr($e->getMessage(), 0, 120)]
            );
            Security::jsonError(500, 'Failed to generate or store the new licence version PDF.', 'ISSUANCE_FAILED');
        }

        // 3. Commit new version + update head pointer on licences (old versions stay untouched)
        $validUntilDate = substr($expiresAtIso, 0, 10);
        Database::transaction(static function (PDO $pdo) use (
            $licenceId,
            $licenceNumber,
            $nextVersion,
            $action,
            $reason,
            $prevVer,
            $approvalReference,
            $approvalEvt,
            $actor,
            $designation,
            $verificationToken,
            $storedOfficial,
            $storedPrint,
            $approvedAtSql,
            $expiresAtSql,
            $validUntilDate,
            $promotePetToApproved,
            $petIdToPromote,
            $lic,
            $ownerSnapshot,
            $petSnapshot,
            $requestId
        ): void {
            if ($promotePetToApproved && $petIdToPromote !== null) {
                $pdo->prepare("UPDATE pet_applications SET status = 'Approved', review_note = ?, valid_until = ?, updated_at = NOW() WHERE id = ?")
                    ->execute([$reason, $validUntilDate, $petIdToPromote]);
            }
            $pdo->prepare(
                'INSERT INTO licence_versions (
                   version_id, licence_id, licence_number, version_number, issuance_model, lifecycle_action,
                   action_reason, previous_version_id, approval_reference, approval_event_id,
                   issuing_actor_id, issuing_actor_role, verification_token,
                   pdf_sha256, print_pdf_sha256, pdf_bytes, print_pdf_bytes, pdf_relpath, print_pdf_relpath,
                   approved_by_name, approved_by_designation, approved_at, issued_at_snapshot, expires_at_snapshot,
                   owner_snapshot_json, pet_snapshot_json
                 ) VALUES (?, ?, ?, ?, \'OFFICER_APPROVAL\', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
            )->execute([
                'ver-' . Security::uuidV4(),
                $licenceId,
                $licenceNumber,
                $nextVersion,
                $action,
                $reason,
                $prevVer['version_id'],
                $approvalReference,
                $approvalEvt['event_id'],
                $actor['id'],
                $actor['role'],
                $verificationToken,
                $storedOfficial['sha256'],
                $storedPrint['sha256'],
                $storedOfficial['byteLength'],
                $storedPrint['byteLength'],
                $storedOfficial['relPath'],
                $storedPrint['relPath'],
                $actor['owner_name'],
                $designation,
                $approvedAtSql,
                $lic['issued_at'],
                $expiresAtSql,
                json_encode($ownerSnapshot, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
                json_encode($petSnapshot, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
            ]);

            $pdo->prepare(
                'UPDATE licences
                 SET current_version = ?, status = \'ACTIVE\', status_reason = ?, expires_at = ?,
                     approved_by_id = ?, approved_by_name = ?, approved_by_role = ?, approved_by_designation = ?,
                     owner_snapshot_json = ?, pet_snapshot_json = ?
                 WHERE licence_id = ?'
            )->execute([
                $nextVersion,
                $reason,
                $expiresAtSql,
                $actor['id'],
                $actor['owner_name'],
                $actor['role'],
                $designation,
                json_encode($ownerSnapshot, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
                json_encode($petSnapshot, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
                $licenceId,
            ]);

            $pdo->prepare("UPDATE issuance_requests SET state = 'COMMITTED' WHERE request_id = ?")->execute([$requestId]);
        });

        AuditService::append(
            $licenceId,
            $licenceNumber,
            $regRef,
            $action === 'RENEWAL' ? 'LICENCE_RENEWED' : 'LICENCE_AMENDED',
            $actorIdent,
            (string)$actor['role'],
            [
                'versionNumber' => $nextVersion,
                'previousVersionId' => $prevVer['version_id'],
                'approvalReference' => $approvalReference,
                'pdfSha256' => $storedOfficial['sha256'],
                'reason' => $reason,
            ]
        );

        $lStmt->execute([$licenceId]);
        return self::formatLicenceDetail($lStmt->fetch(), $actor);
    }

    public static function getByRegistrationRef(string $ref): never
    {
        $actor = AuthService::requireActor();
        $stmt = Database::pdo()->prepare('SELECT * FROM licences WHERE registration_ref = ? LIMIT 1');
        $stmt->execute([$ref]);
        $row = $stmt->fetch();
        if (!is_array($row)) {
            Security::jsonError(404, 'No issued licence found for this registration reference.', 'LICENCE_NOT_FOUND');
        }
        Rbac::assertCanAccessLicence($actor, $row);
        Security::json(200, self::formatLicenceDetail($row, $actor));
    }

    public static function updateStatus(string $licenceId): never
    {
        Security::assertSameOriginForMutation();
        $actor = AuthService::requireActor();
        if (!Rbac::canOperateLicences($actor)) {
            Security::jsonError(403, 'Not authorised to change licence status.', 'APPROVAL_AUTH_DENIED');
        }

        $pdo = Database::pdo();
        $stmt = $pdo->prepare('SELECT * FROM licences WHERE licence_id = ? LIMIT 1');
        $stmt->execute([$licenceId]);
        $lic = $stmt->fetch();
        if (!is_array($lic)) {
            Security::jsonError(404, 'Licence not found.', 'LICENCE_NOT_FOUND');
        }
        Rbac::assertCanAccessLicence($actor, $lic);

        if ($lic['status'] === 'REVOKED') {
            Security::jsonError(409, 'A revoked licence cannot be reactivated or modified.', 'REVOCATION_PERMANENT');
        }

        $body = Security::readJsonBody();
        $target = strtoupper(trim((string)($body['status'] ?? '')));
        $reason = trim((string)($body['reason'] ?? "Status updated to {$target}"));
        if (!in_array($target, ['ACTIVE', 'SUSPENDED', 'REVOKED'], true)) {
            Security::jsonError(400, 'Invalid status.', 'BAD_REQUEST');
        }

        $pdo->prepare('UPDATE licences SET status = ?, status_reason = ? WHERE licence_id = ?')
            ->execute([$target, $reason, $licenceId]);

        $evtType = $target === 'REVOKED' ? 'LICENCE_REVOKED' : ($target === 'SUSPENDED' ? 'LICENCE_SUSPENDED' : 'LICENCE_REACTIVATED');
        AuditService::append(
            $licenceId,
            (string)$lic['licence_number'],
            (string)$lic['registration_ref'],
            $evtType,
            "{$actor['owner_name']} ({$actor['id']})",
            (string)$actor['role'],
            ['previousStatus' => $lic['status'], 'newStatus' => $target, 'reason' => $reason]
        );

        $stmt->execute([$licenceId]);
        Security::json(200, self::formatLicenceDetail($stmt->fetch(), $actor));
    }

    public static function downloadPdf(string $licenceId): never
    {
        $actor = AuthService::requireActor();
        $pdo = Database::pdo();
        $stmt = $pdo->prepare('SELECT * FROM licences WHERE licence_id = ? LIMIT 1');
        $stmt->execute([$licenceId]);
        $lic = $stmt->fetch();
        if (!is_array($lic)) {
            Security::jsonError(404, 'Licence not found.', 'LICENCE_NOT_FOUND');
        }
        Rbac::assertCanAccessLicence($actor, $lic);

        $version = isset($_GET['version']) ? (int)$_GET['version'] : (int)$lic['current_version'];
        $type = (($_GET['type'] ?? 'official') === 'print') ? 'print' : 'official';
        $inline = (($_GET['inline'] ?? '0') === '1');

        $vStmt = $pdo->prepare('SELECT * FROM licence_versions WHERE licence_id = ? AND version_number = ? LIMIT 1');
        $vStmt->execute([$licenceId, $version]);
        $ver = $vStmt->fetch();
        if (!is_array($ver)) {
            Security::jsonError(404, 'Licence version not found.', 'VERSION_NOT_FOUND');
        }

        $rel = $type === 'official' ? (string)$ver['pdf_relpath'] : (string)$ver['print_pdf_relpath'];
        $sha = $type === 'official' ? (string)$ver['pdf_sha256'] : (string)$ver['print_pdf_sha256'];
        $size = $type === 'official' ? (int)$ver['pdf_bytes'] : (int)$ver['print_pdf_bytes'];

        try {
            $bytes = StorageService::readVerifiedFile($rel, $sha, $size);
        } catch (\Throwable $e) {
            AuditService::append(
                $licenceId,
                (string)$lic['licence_number'],
                (string)$lic['registration_ref'],
                'DOWNLOAD_INTEGRITY_FAILURE',
                "{$actor['owner_name']} ({$actor['id']})",
                (string)$actor['role'],
                ['versionNumber' => $version, 'variant' => $type, 'expectedSha256' => $sha]
            );
            Security::jsonError(500, 'Stored licence PDF failed its SHA-256 integrity check and was not released.', 'STORAGE_INTEGRITY_FAILURE');
        }

        if (!$inline) {
            AuditService::append(
                $licenceId,
                (string)$lic['licence_number'],
                (string)$lic['registration_ref'],
                'LICENCE_DOWNLOADED',
                "{$actor['owner_name']} ({$actor['id']})",
                (string)$actor['role'],
                ['versionNumber' => $version, 'variant' => $type, 'sha256' => $sha]
            );
        }

        $suffix = $type === 'official' ? 'OFFICIAL' : 'PRINT_READY_300DPI';
        $filename = Security::sanitizeDownloadFilename("{$lic['licence_number']}_v{$version}_{$suffix}.pdf", 'licence.pdf');
        header('Content-Type: application/pdf');
        header('X-Content-Type-Options: nosniff');
        header('Cross-Origin-Resource-Policy: same-origin');
        header("Content-Security-Policy: default-src 'none'; frame-ancestors 'self';");
        header('Content-Disposition: ' . ($inline ? 'inline' : 'attachment') . "; filename=\"{$filename}\"");
        header("X-Document-SHA256: {$sha}");
        header('Content-Length: ' . strlen($bytes));
        echo $bytes;
        exit;
    }

    /** Public QR verification — strictly zero owner PII. */
    public static function verifyByToken(string $token): never
    {
        RateLimiter::enforce('public-verify', Security::clientIp(), 60, 60);

        $pdo = Database::pdo();
        $stmt = $pdo->prepare('SELECT * FROM licence_versions WHERE verification_token = ? LIMIT 1');
        $stmt->execute([trim($token)]);
        $ver = $stmt->fetch();
        if (!is_array($ver)) {
            Security::json(404, [
                'found' => false,
                'authentic' => false,
                'warning' => 'Unknown or invalid verification token.',
            ]);
        }

        $lStmt = $pdo->prepare('SELECT * FROM licences WHERE licence_id = ? LIMIT 1');
        $lStmt->execute([$ver['licence_id']]);
        $lic = $lStmt->fetch();
        if (!is_array($lic)) {
            Security::json(404, ['found' => false, 'authentic' => false]);
        }

        $pet = json_decode((string)$ver['pet_snapshot_json'], true) ?: [];
        $effective = self::computeEffectiveStatus((string)$lic['status'], (string)$lic['expires_at']);
        $isSuperseded = ((int)$ver['version_number']) < ((int)$lic['current_version']);

        Security::json(200, [
            'found' => true,
            'authentic' => ($effective === 'ACTIVE' && !$isSuperseded),
            'licenceNumber' => $lic['licence_number'],
            'petName' => $pet['petName'] ?? '',
            'petSpecies' => $pet['species'] ?? '',
            'issuingCorporation' => $lic['issuing_corporation'],
            'issuingDepartment' => $lic['issuing_department'],
            'approvedByName' => $ver['approved_by_name'],
            'approvedByDesignation' => $ver['approved_by_designation'],
            'approvalDate' => $ver['approved_at'],
            'approvalReference' => $ver['approval_reference'],
            'issueDate' => $ver['issued_at_snapshot'],
            'expiryDate' => $lic['expires_at'],
            'currentStatus' => $effective,
            'documentVersion' => (int)$ver['version_number'],
            'latestVersion' => (int)$lic['current_version'],
            'isSupersededVersion' => $isSuperseded,
            'issuanceModel' => $ver['issuance_model'],
        ]);
    }

    /** Public uploaded PDF SHA-256 comparison against stored original PDFs. */
    public static function verifyUploadedPdf(): never
    {
        RateLimiter::enforce('public-verify', Security::clientIp(), 60, 60);

        $maxBytes = 20 * 1024 * 1024;
        $raw = file_get_contents('php://input', false, null, 0, $maxBytes + 1);
        if ($raw === false || $raw === '' || strlen($raw) > $maxBytes) {
            Security::jsonError(400, 'Provide a valid PDF file (up to 20 MB).', 'BAD_REQUEST');
        }
        if (!str_starts_with($raw, '%PDF-')) {
            Security::jsonError(400, 'Uploaded file is not a valid PDF document.', 'BAD_REQUEST');
        }
        $sha = hash('sha256', $raw);

        $pdo = Database::pdo();
        $stmt = $pdo->prepare('SELECT * FROM licence_versions WHERE pdf_sha256 = ? OR print_pdf_sha256 = ? LIMIT 1');
        $stmt->execute([$sha, $sha]);
        $ver = $stmt->fetch();
        if (!is_array($ver)) {
            Security::json(200, [
                'uploadedPdfSha256' => $sha,
                'exactOriginalMatch' => false,
                'verdict' => 'PDF_MISMATCH_OR_UNRECOGNIZED',
                'summary' => 'PDF does not match any original licence stored in the Municipal Corporation register.',
            ]);
        }

        $lStmt = $pdo->prepare('SELECT * FROM licences WHERE licence_id = ? LIMIT 1');
        $lStmt->execute([$ver['licence_id']]);
        $lic = $lStmt->fetch();
        $pet = json_decode((string)$ver['pet_snapshot_json'], true) ?: [];
        $effective = self::computeEffectiveStatus((string)$lic['status'], (string)$lic['expires_at']);
        $isSuperseded = ((int)$ver['version_number']) < ((int)$lic['current_version']);
        $matchedVariant = ($ver['pdf_sha256'] === $sha) ? 'official' : 'print-ready';

        Security::json(200, [
            'uploadedPdfSha256' => $sha,
            'exactOriginalMatch' => true,
            'matchedVariant' => $matchedVariant,
            'issuanceModel' => $ver['issuance_model'],
            'matchedLicence' => [
                'licenceNumber' => $lic['licence_number'],
                'petName' => $pet['petName'] ?? '',
                'petSpecies' => $pet['species'] ?? '',
                'issuingCorporation' => $lic['issuing_corporation'],
                'approvedByName' => $ver['approved_by_name'],
                'approvedByDesignation' => $ver['approved_by_designation'],
                'approvalDate' => $ver['approved_at'],
                'issueDate' => $ver['issued_at_snapshot'],
                'expiryDate' => $lic['expires_at'],
                'currentStatus' => $effective,
                'documentVersion' => (int)$ver['version_number'],
                'latestVersion' => (int)$lic['current_version'],
                'isSupersededVersion' => $isSuperseded,
            ],
            'verdict' => ($effective === 'ACTIVE' && !$isSuperseded) ? 'EXACT_ORIGINAL_MATCH_ACTIVE' : 'EXACT_ORIGINAL_MATCH_INACTIVE',
            'summary' => ($effective === 'ACTIVE' && !$isSuperseded)
                ? "Exact original PDF match for active licence {$lic['licence_number']} (v{$ver['version_number']}), approved by {$ver['approved_by_name']}."
                : "Exact original PDF match for {$lic['licence_number']}, but the licence is currently {$effective}.",
        ]);
    }

    /**
     * @param array<string, mixed> $lic
     * @param array<string, mixed>|null $actor
     * @return array<string, mixed>
     */
    private static function formatLicenceDetail(array $lic, ?array $actor = null): array
    {
        $pdo = Database::pdo();
        $vStmt = $pdo->prepare('SELECT * FROM licence_versions WHERE licence_id = ? ORDER BY version_number DESC');
        $vStmt->execute([$lic['licence_id']]);
        $versions = [];
        foreach ($vStmt->fetchAll() as $v) {
            $versions[] = [
                'versionId' => $v['version_id'],
                'versionNumber' => (int)$v['version_number'],
                'issuanceModel' => $v['issuance_model'],
                'lifecycleAction' => $v['lifecycle_action'],
                'actionReason' => $v['action_reason'],
                'approvalReference' => $v['approval_reference'],
                'approvalEventId' => $v['approval_event_id'],
                'previousVersionId' => $v['previous_version_id'],
                'verificationToken' => $v['verification_token'],
                'pdfSha256' => $v['pdf_sha256'],
                'printPdfSha256' => $v['print_pdf_sha256'],
                'pdfGeneratedAt' => $v['created_at'] ?? $v['approved_at'],
                'approvedAt' => $v['approved_at'],
                'approvedByName' => $v['approved_by_name'],
                'approvedByDesignation' => $v['approved_by_designation'],
                'issuedAt' => $v['issued_at_snapshot'],
                'expiresAt' => $v['expires_at_snapshot'],
            ];
        }

        // Only expose internal audit ledger entries to authorised Officials/Admins;
        // avoid running a full-table global AuditService::verifyChain() scan on per-licence reads (DoS prevention).
        $auditHistory = [];
        $canViewAudit = is_array($actor) && (Rbac::isAdmin($actor) || Rbac::isOfficial($actor));
        if ($canViewAudit) {
            $aStmt = $pdo->prepare('SELECT * FROM audit_events WHERE licence_id = ? ORDER BY seq ASC');
            $aStmt->execute([$lic['licence_id']]);
            foreach ($aStmt->fetchAll() as $a) {
                $auditHistory[] = [
                    'eventId' => $a['event_id'],
                    'licenceId' => $a['licence_id'],
                    'licenceNumber' => $a['licence_number'],
                    'registrationRef' => $a['registration_ref'],
                    'eventType' => $a['event_type'],
                    'actorIdentity' => $a['actor_identity'],
                    'actorRole' => $a['actor_role'],
                    'utcTimestamp' => $a['utc_timestamp'],
                    'metadata' => json_decode((string)$a['metadata_json'], true) ?: [],
                    'prevEventHash' => $a['prev_event_hash'],
                    'currentEventHash' => $a['current_event_hash'],
                ];
            }
        }

        return [
            'licenceId' => $lic['licence_id'],
            'licenceNumber' => $lic['licence_number'],
            'registrationRef' => $lic['registration_ref'],
            'petId' => $lic['pet_id'],
            'currentVersion' => (int)$lic['current_version'],
            'storedStatus' => $lic['status'],
            'effectiveStatus' => self::computeEffectiveStatus((string)$lic['status'], (string)$lic['expires_at']),
            'statusReason' => $lic['status_reason'],
            'issuedAt' => $lic['issued_at'],
            'expiresAt' => $lic['expires_at'],
            'issuingCorporation' => $lic['issuing_corporation'],
            'issuingDepartment' => $lic['issuing_department'],
            'approvedByName' => $lic['approved_by_name'],
            'approvedByDesignation' => $lic['approved_by_designation'],
            'versions' => $versions,
            'auditHistory' => $auditHistory,
        ];
    }
}
