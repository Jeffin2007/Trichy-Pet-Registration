<?php
declare(strict_types=1);

namespace Tcmc\PetLicence\Controllers;

use PDO;
use Tcmc\PetLicence\AuditService;
use Tcmc\PetLicence\AuthService;
use Tcmc\PetLicence\Database;
use Tcmc\PetLicence\Rbac;
use Tcmc\PetLicence\Security;
use Tcmc\PetLicence\StorageService;

final class PetController
{
    public static function list(): never
    {
        $actor = AuthService::requireActor();
        $pdo = Database::pdo();

        $selectCols = 'SELECT p.*, u.title AS owner_title, u.owner_name, u.mobile_number AS owner_mobile,
                              u.email AS owner_email, u.street_name AS owner_street, u.door_no AS owner_door,
                              u.locality_building_name AS owner_locality, u.pin_code AS owner_pin_code
                       FROM pet_applications p
                       INNER JOIN users u ON u.id = p.owner_id';

        if (Rbac::isAdmin($actor)) {
            $stmt = $pdo->query("{$selectCols} ORDER BY p.submitted_at DESC");
            $rows = $stmt->fetchAll();
        } elseif (Rbac::isOfficial($actor)) {
            $stmt = $pdo->prepare("{$selectCols} WHERE p.zone = ? ORDER BY p.submitted_at DESC");
            $stmt->execute([$actor['zone']]);
            $rows = $stmt->fetchAll();
        } else {
            $stmt = $pdo->prepare("{$selectCols} WHERE p.owner_id = ? ORDER BY p.submitted_at DESC");
            $stmt->execute([$actor['id']]);
            $rows = $stmt->fetchAll();
        }

        $pets = array_map([self::class, 'hydratePetApplication'], $rows);
        Security::json(200, ['pets' => $pets]);
    }

    public static function createBatch(): never
    {
        Security::assertSameOriginForMutation();
        $actor = AuthService::requireActor();
        Rbac::requireRole($actor, ['Pet Owner']);

        $body = Security::readJsonBody();
        $staged = $body['pets'] ?? null;
        if (!is_array($staged) || count($staged) === 0 || count($staged) > 10) {
            Security::jsonError(400, 'Provide between 1 and 10 pets per registration submission.', 'BAD_REQUEST');
        }

        $stagedFiles = [];
        try {
        $createdIds = Database::transaction(static function (PDO $pdo) use ($actor, $staged, &$stagedFiles): array {
            $ids = [];
            $year = (int)gmdate('Y');
            $validUntil = gmdate('Y-m-d', strtotime('+1 year'));

            foreach ($staged as $idx => $item) {
                if (!is_array($item)) {
                    Security::jsonError(400, 'Invalid pet entry in batch.', 'BAD_REQUEST');
                }
                $petName = mb_substr(trim((string)($item['petName'] ?? '')), 0, 100);
                $species = mb_substr(trim((string)($item['species'] ?? '')), 0, 80);
                $breed = mb_substr(trim((string)($item['breed'] ?? '')), 0, 100);
                $colour = mb_substr(trim((string)($item['colour'] ?? '')), 0, 60);
                $sex = in_array($item['sex'] ?? '', ['Male', 'Female'], true) ? (string)$item['sex'] : 'Male';
                $ageYears = max(0, min(40, (int)($item['ageYears'] ?? 0)));
                $ageMonths = max(0, min(11, (int)($item['ageMonths'] ?? 0)));
                $isMicrochipped = ($item['isMicrochipped'] ?? 'No') === 'Yes' ? 'Yes' : 'No';
                $microchipNumber = mb_substr(trim((string)($item['microchipNumber'] ?? '')), 0, 32);
                $isArv = ($item['isArvAdministered'] ?? 'No') === 'Yes' ? 'Yes' : 'No';
                $arvDate = mb_substr(trim((string)($item['arvDate'] ?? '')), 0, 20);

                if ($petName === '' || $species === '' || $breed === '' || $colour === '') {
                    Security::jsonError(400, 'Pet name, species, breed, and colour are required.', 'BAD_REQUEST');
                }
                if ($isMicrochipped === 'Yes' && $microchipNumber !== '' && !preg_match('/^\d{15}$/', $microchipNumber)) {
                    Security::jsonError(400, 'Microchip number must be exactly 15 numeric digits when provided.', 'BAD_REQUEST');
                }
                // Validate ARV date within 365 days whenever ARV is declared Yes
                if ($isArv === 'Yes') {
                    $ts = strtotime($arvDate);
                    if ($arvDate === '' || $ts === false || $ts > time() || $ts < strtotime('-365 days')) {
                        Security::jsonError(400, "ARV vaccination date for {$petName} must be within the last 365 days.", 'INVALID_ARV_DATE');
                    }
                }

                // Block duplicate pet under same owner
                $petNameNorm = strtolower($petName);
                $breedNorm = strtolower($breed);
                $dup = $pdo->prepare(
                    'SELECT 1 FROM pet_applications WHERE owner_id = ? AND pet_name_norm = ? AND breed_norm = ? LIMIT 1'
                );
                $dup->execute([$actor['id'], $petNameNorm, $breedNorm]);
                if ($dup->fetch()) {
                    Security::jsonError(409, "Duplicate pet entry: \"{$petName}\" ({$species} - {$breed}) is already registered under your account.", 'DUPLICATE_PET');
                }

                $petId = 'pet-' . Security::uuidV4();
                $refNo = '';
                for ($attempt = 0; $attempt < 8; $attempt++) {
                    $candidate = sprintf('TRICHY-%d-Z%s-%06d', $year, $actor['zone'], random_int(100000, 999999));
                    $chk = $pdo->prepare('SELECT 1 FROM pet_applications WHERE reference_no = ? LIMIT 1');
                    $chk->execute([$candidate]);
                    if (!$chk->fetch()) {
                        $refNo = $candidate;
                        break;
                    }
                }
                if ($refNo === '') {
                    Security::jsonError(500, 'Could not allocate unique registration reference. Please retry.', 'INTERNAL_ERROR');
                }

                $ins = $pdo->prepare(
                    'INSERT INTO pet_applications (
                       id, reference_no, owner_id, owner_name, owner_mobile, zone, ward_no, status, lifecycle_status,
                       valid_until, renewal_count, pet_name, pet_name_norm, species, identification_mark, breed, breed_norm,
                       colour, sex, age_years, age_months, is_sterilized, is_adopted_from_street,
                       is_microchipped, microchip_number, is_arv_administered, arv_date,
                       last_deworming_date, other_vaccination, previous_license_no,
                       govt_dispensary_name, vet_doctor_name, vet_doctor_mobile, vet_council_number,
                       address_proof_type, address_proof_number
                     ) VALUES (?,?,?,?,?,?,?,\'Pending Verification\',\'Active\',?,0,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
                );
                $ins->execute([
                    $petId,
                    $refNo,
                    $actor['id'],
                    $actor['owner_name'],
                    $actor['mobile_number'],
                    $actor['zone'],
                    $actor['ward_no'],
                    $validUntil,
                    $petName,
                    $petNameNorm,
                    $species,
                    mb_substr(trim((string)($item['identificationMark'] ?? '')), 0, 180),
                    $breed,
                    $breedNorm,
                    $colour,
                    $sex,
                    $ageYears,
                    $ageMonths,
                    ($item['isSterilized'] ?? 'No') === 'Yes' ? 'Yes' : 'No',
                    ($item['isAdoptedFromStreet'] ?? 'No') === 'Yes' ? 'Yes' : 'No',
                    $isMicrochipped,
                    $microchipNumber,
                    $isArv,
                    $arvDate,
                    mb_substr(trim((string)($item['lastDewormingDate'] ?? '')), 0, 20),
                    mb_substr(trim((string)($item['otherVaccination'] ?? 'None')) ?: 'None', 0, 80),
                    mb_substr(trim((string)($item['previousLicenseNo'] ?? '')), 0, 64),
                    mb_substr(trim((string)($item['govtDispensaryName'] ?? '')), 0, 140),
                    mb_substr(trim((string)($item['vetDoctorName'] ?? '')), 0, 140),
                    mb_substr(trim((string)($item['vetDoctorMobile'] ?? '')), 0, 15),
                    mb_substr(trim((string)($item['vetCouncilNumber'] ?? '')), 0, 64),
                    mb_substr(trim((string)($item['addressProofType'] ?? '')), 0, 80),
                    mb_substr(trim((string)($item['addressProofNumber'] ?? '')), 0, 80),
                ]);

                // Store uploaded attachments securely outside web root
                $attachments = is_array($item['attachments'] ?? null) ? $item['attachments'] : [];
                foreach (['ownerPhoto', 'addressProof', 'petPhoto', 'rabiesCert', 'sterilizationCert'] as $docType) {
                    $file = $attachments[$docType] ?? null;
                    if (is_array($file) && !empty($file['dataUrl'])) {
                        $stored = StorageService::storeBase64Attachment(
                            $petId,
                            $docType,
                            (string)($file['name'] ?? "{$docType}.bin"),
                            (string)$file['dataUrl']
                        );
                        $stagedFiles[] = $stored['relPath'];
                        $attIns = $pdo->prepare(
                            'INSERT INTO pet_attachments (
                               attachment_id, pet_id, doc_type, file_name, mime_type,
                               file_size, sha256_hex, storage_relpath
                             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
                        );
                        $attIns->execute([
                            $stored['attachmentId'],
                            $petId,
                            $docType,
                            $stored['originalName'],
                            $stored['mimeType'],
                            $stored['size'],
                            $stored['sha256'],
                            $stored['relPath'],
                        ]);
                    }
                }

                $ids[] = $petId;
            }
            return $ids;
        });
        } catch (\Throwable $e) {
            // Remove orphaned staged files if the DB transaction rolled back
            foreach ($stagedFiles as $rel) {
                try {
                    @unlink(StorageService::resolveSafePath($rel, true));
                } catch (\Throwable) {
                }
            }
            throw $e;
        }

        Security::json(201, ['ok' => true, 'createdIds' => $createdIds]);
    }

    public static function review(string $petId): never
    {
        Security::assertSameOriginForMutation();
        $actor = AuthService::requireActor();
        Rbac::requireApprover($actor);

        $pet = self::fetchPetOrFail($petId);
        Rbac::assertCanAccessPet($actor, $pet);
        if ($pet['lifecycle_status'] === 'Deceased') {
            Security::jsonError(409, 'A deceased pet record is permanently closed.', 'LIFECYCLE_BLOCKED');
        }

        $body = Security::readJsonBody();
        $status = (string)($body['status'] ?? '');
        $note = trim((string)($body['note'] ?? ''));
        if (!in_array($status, ['Approved', 'Action Needed'], true)) {
            Security::jsonError(400, 'Status must be Approved or Action Needed.', 'BAD_REQUEST');
        }

        $pdo = Database::pdo();
        if ($status === 'Action Needed') {
            $upd = $pdo->prepare('UPDATE pet_applications SET status = ?, review_note = ?, updated_at = NOW() WHERE id = ?');
            $upd->execute([$status, mb_substr($note, 0, 500), $petId]);
            Security::json(200, ['ok' => true, 'status' => $status, 'licence' => null]);
        }

        // Transactional issuance: only mark pet_applications = Approved atomically when PDF generation & storage succeed
        $licence = LicenceController::issueForApprovedPet(
            $petId,
            $actor,
            mb_substr($note, 0, 500),
            (string)$pet['status'],
            true
        );

        Security::json(200, ['ok' => true, 'status' => $status, 'licence' => $licence]);
    }

    /**
     * Full-application edit & resubmission by the registered Pet Owner when an officer flagged Action Needed.
     */
    public static function resubmit(string $petId): never
    {
        Security::assertSameOriginForMutation();
        $actor = AuthService::requireActor();
        Rbac::requireRole($actor, ['Pet Owner']);

        $pet = self::fetchPetOrFail($petId);
        if ((string)$pet['owner_id'] !== (string)$actor['id']) {
            Security::jsonError(403, 'Only the registered pet owner can edit and resubmit this application.', 'ACCESS_DENIED');
        }
        if ($pet['status'] !== 'Action Needed') {
            Security::jsonError(409, 'Only applications flagged as Action Needed can be edited and resubmitted.', 'RESUBMIT_NOT_ALLOWED');
        }
        if ($pet['lifecycle_status'] === 'Deceased') {
            Security::jsonError(409, 'A deceased pet record is permanently closed.', 'LIFECYCLE_BLOCKED');
        }

        $body = Security::readJsonBody();
        $item = is_array($body['pet'] ?? null) ? $body['pet'] : $body;

        $petName = mb_substr(trim((string)($item['petName'] ?? '')), 0, 100);
        $species = mb_substr(trim((string)($item['species'] ?? '')), 0, 80);
        $breed = mb_substr(trim((string)($item['breed'] ?? '')), 0, 100);
        $colour = mb_substr(trim((string)($item['colour'] ?? '')), 0, 60);
        $sex = in_array($item['sex'] ?? '', ['Male', 'Female'], true) ? (string)$item['sex'] : 'Male';
        $ageYears = max(0, min(40, (int)($item['ageYears'] ?? 0)));
        $ageMonths = max(0, min(11, (int)($item['ageMonths'] ?? 0)));
        $isMicrochipped = ($item['isMicrochipped'] ?? 'No') === 'Yes' ? 'Yes' : 'No';
        $microchipNumber = mb_substr(trim((string)($item['microchipNumber'] ?? '')), 0, 32);
        $isArv = ($item['isArvAdministered'] ?? 'No') === 'Yes' ? 'Yes' : 'No';
        $arvDate = mb_substr(trim((string)($item['arvDate'] ?? '')), 0, 20);

        if ($petName === '' || $species === '' || $breed === '' || $colour === '') {
            Security::jsonError(400, 'Pet name, species, breed, and colour are required.', 'BAD_REQUEST');
        }
        if ($isMicrochipped === 'Yes' && $microchipNumber !== '' && !preg_match('/^\d{15}$/', $microchipNumber)) {
            Security::jsonError(400, 'Microchip number must be exactly 15 numeric digits when provided.', 'BAD_REQUEST');
        }
        if ($isArv === 'Yes') {
            $ts = strtotime($arvDate);
            if ($arvDate === '' || $ts === false || $ts > time() || $ts < strtotime('-365 days')) {
                Security::jsonError(400, 'ARV vaccination date must be within the last 365 days.', 'INVALID_ARV_DATE');
            }
        }

        $petNameNorm = strtolower($petName);
        $breedNorm = strtolower($breed);
        $stagedFiles = [];

        try {
        Database::transaction(static function (PDO $pdo) use (
            $petId,
            $actor,
            $item,
            $petName,
            $petNameNorm,
            $species,
            $breed,
            $breedNorm,
            $colour,
            $sex,
            $ageYears,
            $ageMonths,
            $isMicrochipped,
            $microchipNumber,
            $isArv,
            $arvDate,
            &$stagedFiles
        ): void {
            $dup = $pdo->prepare(
                'SELECT 1 FROM pet_applications WHERE owner_id = ? AND pet_name_norm = ? AND breed_norm = ? AND id <> ? LIMIT 1'
            );
            $dup->execute([$actor['id'], $petNameNorm, $breedNorm, $petId]);
            if ($dup->fetch()) {
                Security::jsonError(409, "Duplicate pet entry: \"{$petName}\" ({$species} - {$breed}) is already registered under your account.", 'DUPLICATE_PET');
            }

            $upd = $pdo->prepare(
                "UPDATE pet_applications
                 SET status = 'Pending Verification',
                     review_note = 'Edited and resubmitted by citizen for veterinary verification.',
                     pet_name = ?, pet_name_norm = ?, species = ?, identification_mark = ?,
                     breed = ?, breed_norm = ?, colour = ?, sex = ?,
                     age_years = ?, age_months = ?,
                     is_sterilized = ?, is_adopted_from_street = ?,
                     is_microchipped = ?, microchip_number = ?,
                     is_arv_administered = ?, arv_date = ?,
                     last_deworming_date = ?, other_vaccination = ?,
                     previous_license_no = ?, govt_dispensary_name = ?,
                     vet_doctor_name = ?, vet_doctor_mobile = ?, vet_council_number = ?,
                     address_proof_type = ?, address_proof_number = ?,
                     updated_at = NOW()
                 WHERE id = ?"
            );
            $upd->execute([
                $petName,
                $petNameNorm,
                $species,
                mb_substr(trim((string)($item['identificationMark'] ?? '')), 0, 180),
                $breed,
                $breedNorm,
                $colour,
                $sex,
                $ageYears,
                $ageMonths,
                ($item['isSterilized'] ?? 'No') === 'Yes' ? 'Yes' : 'No',
                ($item['isAdoptedFromStreet'] ?? 'No') === 'Yes' ? 'Yes' : 'No',
                $isMicrochipped,
                $microchipNumber,
                $isArv,
                $arvDate,
                mb_substr(trim((string)($item['lastDewormingDate'] ?? '')), 0, 20),
                mb_substr(trim((string)($item['otherVaccination'] ?? 'None')) ?: 'None', 0, 80),
                mb_substr(trim((string)($item['previousLicenseNo'] ?? '')), 0, 64),
                mb_substr(trim((string)($item['govtDispensaryName'] ?? '')), 0, 140),
                mb_substr(trim((string)($item['vetDoctorName'] ?? '')), 0, 140),
                mb_substr(trim((string)($item['vetDoctorMobile'] ?? '')), 0, 15),
                mb_substr(trim((string)($item['vetCouncilNumber'] ?? '')), 0, 64),
                mb_substr(trim((string)($item['addressProofType'] ?? '')), 0, 80),
                mb_substr(trim((string)($item['addressProofNumber'] ?? '')), 0, 80),
                $petId,
            ]);

            // Store any newly uploaded replacement attachments (ignore unchanged /api/attachments/... URLs)
            $attachments = is_array($item['attachments'] ?? null) ? $item['attachments'] : [];
            foreach (['ownerPhoto', 'addressProof', 'petPhoto', 'rabiesCert', 'sterilizationCert'] as $docType) {
                $file = $attachments[$docType] ?? null;
                if (is_array($file) && !empty($file['dataUrl']) && str_starts_with((string)$file['dataUrl'], 'data:')) {
                    $stored = StorageService::storeBase64Attachment(
                        $petId,
                        $docType,
                        (string)($file['name'] ?? "{$docType}.bin"),
                        (string)$file['dataUrl']
                    );
                    $stagedFiles[] = $stored['relPath'];
                    $pdo->prepare(
                        'INSERT INTO pet_attachments (
                           attachment_id, pet_id, doc_type, file_name, mime_type,
                           file_size, sha256_hex, storage_relpath
                         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
                    )->execute([
                        $stored['attachmentId'],
                        $petId,
                        $docType,
                        $stored['originalName'],
                        $stored['mimeType'],
                        $stored['size'],
                        $stored['sha256'],
                        $stored['relPath'],
                    ]);
                }
            }
        });
        } catch (\Throwable $e) {
            foreach ($stagedFiles as $rel) {
                try {
                    @unlink(StorageService::resolveSafePath($rel, true));
                } catch (\Throwable) {
                }
            }
            throw $e;
        }

        Security::json(200, ['ok' => true]);
    }

    public static function renew(string $petId): never
    {
        Security::assertSameOriginForMutation();
        $actor = AuthService::requireActor();
        $pet = self::fetchPetOrFail($petId);
        if ((string)$pet['owner_id'] !== (string)$actor['id']) {
            Security::jsonError(403, 'Only the registered pet owner can submit an annual renewal.', 'ACCESS_DENIED');
        }
        if ($pet['lifecycle_status'] === 'Deceased') {
            Security::jsonError(409, 'Cannot renew a licence for a deceased pet.', 'LIFECYCLE_BLOCKED');
        }
        if ($pet['status'] !== 'Approved' || $pet['lifecycle_status'] !== 'Active') {
            Security::jsonError(409, 'Only an Active approved pet licence can be renewed.', 'LIFECYCLE_BLOCKED');
        }
        // Server-side enforcement of the 10-day pre-expiry renewal window
        $expTs = strtotime(((string)$pet['valid_until']) . ' 23:59:59 UTC');
        if ($expTs !== false && (($expTs - time()) / 86400) > 10) {
            Security::jsonError(409, 'Annual licence renewal opens within 10 days before the expiry date.', 'RENEWAL_WINDOW_CLOSED');
        }

        $body = Security::readJsonBody();
        $arvDate = trim((string)($body['arvDate'] ?? ''));
        $ts = strtotime($arvDate);
        if ($arvDate === '' || $ts === false || $ts > time() || $ts < strtotime('-365 days')) {
            Security::jsonError(400, 'Updated ARV vaccination date must be within the last 365 days.', 'INVALID_ARV_DATE');
        }

        Database::transaction(static function (PDO $pdo) use ($petId, $body, $arvDate, $pet): void {
            $isResubmission = $pet['status'] === 'Action Needed';
            $nextCount = $isResubmission ? (int)$pet['renewal_count'] : ((int)$pet['renewal_count']) + 1;
            $note = $isResubmission
                ? 'Corrected application & vaccination certificate resubmitted for veterinary verification.'
                : "Annual renewal #{$nextCount} submitted for veterinary verification.";
            $upd = $pdo->prepare(
                "UPDATE pet_applications
                 SET is_arv_administered = 'Yes', arv_date = ?, vet_doctor_name = ?, vet_council_number = ?,
                     status = 'Pending Verification', renewal_count = ?, review_note = ?, updated_at = NOW()
                 WHERE id = ?"
            );
            $upd->execute([
                $arvDate,
                trim((string)($body['vetDoctorName'] ?? $pet['vet_doctor_name'])),
                trim((string)($body['vetCouncilNumber'] ?? $pet['vet_council_number'])),
                $nextCount,
                $note,
                $petId,
            ]);

            if (is_array($body['rabiesCert'] ?? null) && !empty($body['rabiesCert']['dataUrl'])) {
                $stored = StorageService::storeBase64Attachment(
                    $petId,
                    'rabiesCert',
                    (string)($body['rabiesCert']['name'] ?? 'rabies_cert.pdf'),
                    (string)$body['rabiesCert']['dataUrl']
                );
                $attIns = $pdo->prepare(
                    'INSERT INTO pet_attachments (
                       attachment_id, pet_id, doc_type, file_name, mime_type,
                       file_size, sha256_hex, storage_relpath
                     ) VALUES (?, ?, \'rabiesCert\', ?, ?, ?, ?, ?)'
                );
                $attIns->execute([
                    $stored['attachmentId'],
                    $petId,
                    $stored['originalName'],
                    $stored['mimeType'],
                    $stored['size'],
                    $stored['sha256'],
                    $stored['relPath'],
                ]);
            }
        });

        Security::json(200, ['ok' => true]);
    }

    public static function updateLifecycle(string $petId): never
    {
        Security::assertSameOriginForMutation();
        $actor = AuthService::requireActor();
        $pet = self::fetchPetOrFail($petId);
        Rbac::assertCanAccessPet($actor, $pet);
        if ($pet['lifecycle_status'] === 'Deceased') {
            Security::jsonError(409, 'A pet marked as Deceased is permanently closed and cannot be reactivated.', 'LIFECYCLE_BLOCKED');
        }

        $body = Security::readJsonBody();
        $status = (string)($body['lifecycleStatus'] ?? '');
        $note = trim((string)($body['lifecycleNote'] ?? ''));
        if (!in_array($status, ['Active', 'Lost', 'Deceased'], true)) {
            Security::jsonError(400, 'Invalid lifecycle status.', 'BAD_REQUEST');
        }

        $pdo = Database::pdo();
        $pdo->prepare('UPDATE pet_applications SET lifecycle_status = ?, lifecycle_note = ?, updated_at = NOW() WHERE id = ?')
            ->execute([$status, $note, $petId]);

        if ($status === 'Lost' || $status === 'Deceased') {
            $pdo->prepare("UPDATE ownership_transfers SET status = 'CANCELLED', resolved_at = NOW(), resolution_note = ? WHERE pet_id = ? AND status = 'PENDING'")
                ->execute(["Automatically cancelled because pet was marked {$status}.", $petId]);
        }

        // Mirror Official/Admin lifecycle changes onto the authoritative licence register & audit trail
        if ((Rbac::isAdmin($actor) || Rbac::isOfficial($actor)) && $pet['status'] === 'Approved') {
            $lStmt = $pdo->prepare('SELECT * FROM licences WHERE pet_id = ? LIMIT 1');
            $lStmt->execute([$petId]);
            $lic = $lStmt->fetch();
            if (is_array($lic) && $lic['status'] !== 'REVOKED') {
                $targetLicStatus = $status === 'Deceased' ? 'REVOKED' : ($status === 'Lost' ? 'SUSPENDED' : 'ACTIVE');
                if ($lic['status'] !== $targetLicStatus) {
                    $reason = $note !== ''
                        ? $note
                        : ($status === 'Deceased'
                            ? 'Pet reported deceased — licence permanently revoked'
                            : ($status === 'Lost'
                                ? 'Pet reported lost/missing — licence suspended'
                                : 'Pet recovered and marked active — licence reactivated'));
                    $pdo->prepare('UPDATE licences SET status = ?, status_reason = ? WHERE licence_id = ?')
                        ->execute([$targetLicStatus, $reason, $lic['licence_id']]);
                    $evtType = $targetLicStatus === 'REVOKED' ? 'LICENCE_REVOKED' : ($targetLicStatus === 'SUSPENDED' ? 'LICENCE_SUSPENDED' : 'LICENCE_REACTIVATED');
                    AuditService::append(
                        (string)$lic['licence_id'],
                        (string)$lic['licence_number'],
                        (string)$lic['registration_ref'],
                        $evtType,
                        "{$actor['owner_name']} ({$actor['id']})",
                        (string)$actor['role'],
                        ['previousStatus' => $lic['status'], 'newStatus' => $targetLicStatus, 'reason' => $reason]
                    );
                }
            }
        }

        Security::json(200, ['ok' => true]);
    }

    public static function requestTransfer(string $petId): never
    {
        Security::assertSameOriginForMutation();
        $actor = AuthService::requireActor();
        $pet = self::fetchPetOrFail($petId);
        if ((string)$pet['owner_id'] !== (string)$actor['id']) {
            Security::jsonError(403, 'Only the current registered owner can initiate an ownership transfer.', 'ACCESS_DENIED');
        }
        if ($pet['status'] !== 'Approved' || $pet['lifecycle_status'] !== 'Active') {
            Security::jsonError(409, 'Only an Approved and Active pet licence can be transferred.', 'LIFECYCLE_BLOCKED');
        }

        $body = Security::readJsonBody();
        $toMobile = preg_replace('/\D/', '', (string)($body['toOwnerMobile'] ?? '')) ?? '';
        $reason = trim((string)($body['reason'] ?? 'Adoption'));
        if (strlen($toMobile) !== 10 || $toMobile === (string)$actor['mobile_number']) {
            Security::jsonError(400, 'Enter a valid 10-digit mobile number of a different registered Pet Owner.', 'BAD_REQUEST');
        }

        $pdo = Database::pdo();
        $recStmt = $pdo->prepare("SELECT * FROM users WHERE mobile_number = ? AND role = 'Pet Owner' AND active = TRUE LIMIT 1");
        $recStmt->execute([$toMobile]);
        $recipient = $recStmt->fetch();
        if (!is_array($recipient)) {
            Security::jsonError(404, 'No registered Pet Owner account found with that mobile number.', 'NOT_FOUND');
        }

        // Prevent duplicate pet collision on recipient account before creating transfer
        $dupRec = $pdo->prepare(
            'SELECT 1 FROM pet_applications WHERE owner_id = ? AND pet_name_norm = ? AND breed_norm = ? LIMIT 1'
        );
        $dupRec->execute([$recipient['id'], $pet['pet_name_norm'], $pet['breed_norm']]);
        if ($dupRec->fetch()) {
            Security::jsonError(409, 'Recipient already has a registered pet with the same name and breed.', 'DUPLICATE_PET');
        }

        Database::transaction(static function (PDO $pdo) use ($petId, $actor, $recipient, $reason, $body): void {
            // Lock pet row so two concurrent transfer requests cannot both pass the pending check
            $pdo->prepare('SELECT id FROM pet_applications WHERE id = ? FOR UPDATE')->execute([$petId]);
            $pend = $pdo->prepare("SELECT 1 FROM ownership_transfers WHERE pet_id = ? AND status = 'PENDING' LIMIT 1");
            $pend->execute([$petId]);
            if ($pend->fetch()) {
                Security::jsonError(409, 'An ownership transfer request is already pending verification.', 'TRANSFER_PENDING');
            }

            $nocId = null;
            if (is_array($body['nocDocument'] ?? null) && !empty($body['nocDocument']['dataUrl'])) {
                $stored = StorageService::storeBase64Attachment(
                    $petId,
                    'transferNoc',
                    (string)($body['nocDocument']['name'] ?? 'noc.pdf'),
                    (string)$body['nocDocument']['dataUrl']
                );
                $nocId = $stored['attachmentId'];
                $pdo->prepare(
                    'INSERT INTO pet_attachments (
                       attachment_id, pet_id, doc_type, file_name, mime_type,
                       file_size, sha256_hex, storage_relpath
                     ) VALUES (?, ?, \'transferNoc\', ?, ?, ?, ?, ?)'
                )->execute([
                    $nocId,
                    $petId,
                    $stored['originalName'],
                    $stored['mimeType'],
                    $stored['size'],
                    $stored['sha256'],
                    $stored['relPath'],
                ]);
            }
            $pdo->prepare(
                'INSERT INTO ownership_transfers (
                   transfer_id, pet_id,
                   from_owner_id, from_owner_name, from_owner_mobile, from_zone, from_ward_no,
                   to_owner_id, to_owner_name, to_owner_mobile, to_zone, to_ward_no,
                   reason, noc_attachment_id, status
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, \'PENDING\')'
            )->execute([
                'trf-' . Security::uuidV4(),
                $petId,
                $actor['id'],
                $actor['owner_name'],
                $actor['mobile_number'],
                $actor['zone'],
                $actor['ward_no'],
                $recipient['id'],
                $recipient['owner_name'],
                $recipient['mobile_number'],
                $recipient['zone'],
                $recipient['ward_no'],
                mb_substr($reason, 0, 160),
                $nocId,
            ]);
        });

        Security::json(201, ['ok' => true]);
    }

    public static function resolveTransfer(string $petId): never
    {
        Security::assertSameOriginForMutation();
        $actor = AuthService::requireActor();
        Rbac::requireApprover($actor);

        $pet = self::fetchPetOrFail($petId);
        Rbac::assertCanAccessPet($actor, $pet);

        $body = Security::readJsonBody();
        $decision = (string)($body['decision'] ?? '');
        $note = mb_substr(trim((string)($body['note'] ?? '')), 0, 255);
        if (!in_array($decision, ['approve', 'reject'], true)) {
            Security::jsonError(400, 'Decision must be approve or reject.', 'BAD_REQUEST');
        }

        Database::transaction(static function (PDO $pdo) use ($decision, $note, $actor, $petId, $pet): void {
            // Lock pet + pending transfer inside transaction to prevent double-approval race conditions
            $pdo->prepare('SELECT id FROM pet_applications WHERE id = ? FOR UPDATE')->execute([$petId]);
            $trStmt = $pdo->prepare("SELECT * FROM ownership_transfers WHERE pet_id = ? AND status = 'PENDING' LIMIT 1 FOR UPDATE");
            $trStmt->execute([$petId]);
            $transfer = $trStmt->fetch();
            if (!is_array($transfer)) {
                Security::jsonError(404, 'No pending transfer request found for this pet.', 'NOT_FOUND');
            }

            if ($decision === 'approve') {
                $dupRec = $pdo->prepare(
                    'SELECT 1 FROM pet_applications WHERE owner_id = ? AND pet_name_norm = ? AND breed_norm = ? AND id <> ? LIMIT 1'
                );
                $dupRec->execute([$transfer['to_owner_id'], $pet['pet_name_norm'], $pet['breed_norm'], $petId]);
                if ($dupRec->fetch()) {
                    Security::jsonError(409, 'Recipient already has a registered pet with the same name and breed.', 'DUPLICATE_PET');
                }
            }

            $newStatus = $decision === 'approve' ? 'APPROVED' : 'REJECTED';
            $pdo->prepare(
                'UPDATE ownership_transfers SET status = ?, resolved_at = NOW(), resolved_by_id = ?, resolved_by_name = ?, resolution_note = ? WHERE transfer_id = ?'
            )->execute([$newStatus, $actor['id'], $actor['owner_name'], $note, $transfer['transfer_id']]);

            if ($decision === 'approve') {
                $pdo->prepare(
                    'UPDATE pet_applications SET owner_id = ?, owner_name = ?, owner_mobile = ?, zone = ?, ward_no = ?, review_note = ?, updated_at = NOW() WHERE id = ?'
                )->execute([
                    $transfer['to_owner_id'],
                    $transfer['to_owner_name'],
                    $transfer['to_owner_mobile'],
                    $transfer['to_zone'],
                    $transfer['to_ward_no'],
                    $note ?: 'Ownership transfer approved.',
                    $petId,
                ]);

                // Immediately sync licences.owner_snapshot_json so old owner & old zone lose licence access atomically
                LicenceController::syncTransferredOwnerSnapshotInTx($pdo, $petId, (string)$transfer['to_owner_id']);
            }
        });

        if ($decision === 'approve') {
            LicenceController::amendOwnerAfterTransfer($petId, $actor, $note ?: 'Ownership transfer approved');
        }

        Security::json(200, ['ok' => true, 'decision' => $decision]);
    }

    public static function downloadAttachment(string $attachmentId): never
    {
        $actor = AuthService::requireActor();
        $pdo = Database::pdo();
        $stmt = $pdo->prepare(
            'SELECT a.*, p.owner_id, p.zone FROM pet_attachments a INNER JOIN pet_applications p ON p.id = a.pet_id WHERE a.attachment_id = ? LIMIT 1'
        );
        $stmt->execute([$attachmentId]);
        $row = $stmt->fetch();
        if (!is_array($row)) {
            Security::jsonError(404, 'Attachment not found.', 'NOT_FOUND');
        }
        Rbac::assertCanAccessPet($actor, $row);

        $allowedMimes = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
        $mime = (string)$row['mime_type'];
        if (!in_array($mime, $allowedMimes, true)) {
            Security::jsonError(403, 'Attachment MIME type is not permitted for download.', 'INVALID_MIME');
        }

        $bytes = StorageService::readVerifiedFile((string)$row['storage_relpath'], (string)$row['sha256_hex'], (int)$row['file_size']);
        if ($mime === 'application/pdf' && !str_starts_with($bytes, '%PDF-')) {
            Security::jsonError(500, 'Stored PDF attachment failed header validation.', 'STORAGE_INTEGRITY_FAILURE');
        }

        $forceDownload = (($_GET['download'] ?? '0') === '1');
        $disposition = $forceDownload ? 'attachment' : 'inline';
        $safeName = Security::sanitizeDownloadFilename((string)$row['file_name'], 'attachment.bin');

        header('Content-Type: ' . $mime);
        header('X-Content-Type-Options: nosniff');
        header('Cross-Origin-Resource-Policy: same-origin');
        header($mime === 'application/pdf'
            ? "Content-Security-Policy: default-src 'none'; frame-ancestors 'self';"
            : "Content-Security-Policy: default-src 'none'; sandbox");
        header("Content-Disposition: {$disposition}; filename=\"{$safeName}\"");
        header('Content-Length: ' . strlen($bytes));
        echo $bytes;
        exit;
    }

    /** @return array<string, mixed> */
    private static function fetchPetOrFail(string $petId): array
    {
        $stmt = Database::pdo()->prepare('SELECT * FROM pet_applications WHERE id = ? LIMIT 1');
        $stmt->execute([$petId]);
        $row = $stmt->fetch();
        if (!is_array($row)) {
            Security::jsonError(404, 'Pet application not found.', 'NOT_FOUND');
        }
        return $row;
    }

    /**
     * Hydrates a DB row into the exact PetApplication JSON shape expected by the React frontend.
     *
     * @param array<string, mixed> $row
     * @return array<string, mixed>
     */
    private static function hydratePetApplication(array $row): array
    {
        $pdo = Database::pdo();
        $attStmt = $pdo->prepare('SELECT attachment_id, doc_type, file_name, mime_type, file_size FROM pet_attachments WHERE pet_id = ? ORDER BY uploaded_at DESC');
        $attStmt->execute([$row['id']]);
        $attachments = [
            'ownerPhoto' => null,
            'addressProof' => null,
            'petPhoto' => null,
            'rabiesCert' => null,
            'sterilizationCert' => null,
        ];
        $nocByAttId = [];
        foreach ($attStmt->fetchAll() as $a) {
            $dt = (string)$a['doc_type'];
            $item = [
                'name' => $a['file_name'],
                'type' => $a['mime_type'],
                'size' => (int)$a['file_size'],
                'dataUrl' => '/api/attachments/' . rawurlencode((string)$a['attachment_id']),
            ];
            if ($dt === 'transferNoc') {
                $nocByAttId[(string)$a['attachment_id']] = $item;
            } elseif (array_key_exists($dt, $attachments) && $attachments[$dt] === null) {
                $attachments[$dt] = $item;
            }
        }

        $trStmt = $pdo->prepare('SELECT * FROM ownership_transfers WHERE pet_id = ? ORDER BY requested_at ASC');
        $trStmt->execute([$row['id']]);
        $pendingTransfer = null;
        $transferHistory = [];
        foreach ($trStmt->fetchAll() as $tr) {
            if ($tr['status'] === 'PENDING') {
                $pendingTransfer = [
                    'fromOwnerId' => $tr['from_owner_id'],
                    'fromOwnerName' => $tr['from_owner_name'],
                    'fromOwnerMobile' => $tr['from_owner_mobile'],
                    'fromZone' => $tr['from_zone'],
                    'fromWardNo' => $tr['from_ward_no'],
                    'toOwnerId' => $tr['to_owner_id'],
                    'toOwnerName' => $tr['to_owner_name'],
                    'toOwnerMobile' => $tr['to_owner_mobile'],
                    'toZone' => $tr['to_zone'],
                    'toWardNo' => $tr['to_ward_no'],
                    'reason' => $tr['reason'],
                    'requestedAt' => $tr['requested_at'],
                    'nocDocument' => $tr['noc_attachment_id'] ? ($nocByAttId[(string)$tr['noc_attachment_id']] ?? null) : null,
                ];
            } elseif ($tr['status'] === 'APPROVED') {
                $transferHistory[] = [
                    'fromOwnerName' => $tr['from_owner_name'],
                    'fromOwnerMobile' => $tr['from_owner_mobile'],
                    'toOwnerName' => $tr['to_owner_name'],
                    'toOwnerMobile' => $tr['to_owner_mobile'],
                    'reason' => $tr['reason'],
                    'transferredAt' => (string)($tr['resolved_at'] ?? $tr['requested_at']),
                    'approvedBy' => (string)($tr['resolved_by_name'] ?? 'Municipal Officer'),
                ];
            }
        }

        return [
            'id' => $row['id'],
            'referenceNo' => $row['reference_no'],
            'ownerId' => $row['owner_id'],
            'ownerName' => $row['owner_name'] ?? '',
            'ownerMobile' => $row['owner_mobile'] ?? '',
            'ownerDetails' => [
                'title' => (string)($row['owner_title'] ?? ''),
                'ownerName' => (string)($row['owner_name'] ?? ''),
                'mobileNumber' => (string)($row['owner_mobile'] ?? ''),
                'email' => (string)($row['owner_email'] ?? ''),
                'address' => [
                    'doorNo' => (string)($row['owner_door'] ?? ''),
                    'localityBuildingName' => (string)($row['owner_locality'] ?? ''),
                    'streetName' => (string)($row['owner_street'] ?? ''),
                    'zone' => (string)$row['zone'],
                    'wardNo' => (string)$row['ward_no'],
                    'pinCode' => (string)($row['owner_pin_code'] ?? ''),
                ],
            ],
            'zone' => $row['zone'],
            'wardNo' => $row['ward_no'],
            'status' => $row['status'],
            'lifecycleStatus' => $row['lifecycle_status'],
            'lifecycleNote' => $row['lifecycle_note'],
            'reviewNote' => $row['review_note'],
            'pendingTransfer' => $pendingTransfer,
            'transferHistory' => $transferHistory,
            'submittedAt' => $row['submitted_at'],
            'validUntil' => $row['valid_until'],
            'renewalCount' => (int)$row['renewal_count'],
            'petName' => $row['pet_name'],
            'species' => $row['species'],
            'identificationMark' => $row['identification_mark'],
            'breed' => $row['breed'],
            'colour' => $row['colour'],
            'sex' => $row['sex'],
            'ageYears' => (string)$row['age_years'],
            'ageMonths' => (string)$row['age_months'],
            'isSterilized' => $row['is_sterilized'],
            'isAdoptedFromStreet' => $row['is_adopted_from_street'],
            'isMicrochipped' => $row['is_microchipped'],
            'microchipNumber' => $row['microchip_number'],
            'isArvAdministered' => $row['is_arv_administered'],
            'arvDate' => $row['arv_date'],
            'lastDewormingDate' => $row['last_deworming_date'],
            'otherVaccination' => $row['other_vaccination'],
            'previousLicenseNo' => $row['previous_license_no'],
            'govtDispensaryName' => $row['govt_dispensary_name'],
            'vetDoctorName' => $row['vet_doctor_name'],
            'vetDoctorMobile' => $row['vet_doctor_mobile'],
            'vetCouncilNumber' => $row['vet_council_number'],
            'addressProofType' => $row['address_proof_type'],
            'addressProofNumber' => $row['address_proof_number'],
            'attachments' => $attachments,
        ];
    }
}
