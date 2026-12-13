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

        if (Rbac::isAdmin($actor)) {
            $stmt = $pdo->query(
                'SELECT p.*, u.owner_name, u.mobile_number AS owner_mobile
                 FROM pet_applications p
                 INNER JOIN users u ON u.id = p.owner_id
                 ORDER BY p.submitted_at DESC'
            );
            $rows = $stmt->fetchAll();
        } elseif (Rbac::isOfficial($actor)) {
            $stmt = $pdo->prepare(
                'SELECT p.*, u.owner_name, u.mobile_number AS owner_mobile
                 FROM pet_applications p
                 INNER JOIN users u ON u.id = p.owner_id
                 WHERE p.zone = ?
                 ORDER BY p.submitted_at DESC'
            );
            $stmt->execute([$actor['zone']]);
            $rows = $stmt->fetchAll();
        } else {
            $stmt = $pdo->prepare(
                'SELECT p.*, u.owner_name, u.mobile_number AS owner_mobile
                 FROM pet_applications p
                 INNER JOIN users u ON u.id = p.owner_id
                 WHERE p.owner_id = ?
                 ORDER BY p.submitted_at DESC'
            );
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

        $createdIds = Database::transaction(static function (PDO $pdo) use ($actor, $staged): array {
            $ids = [];
            $year = (int)gmdate('Y');
            $validUntil = gmdate('Y-m-d', strtotime('+1 year'));

            foreach ($staged as $idx => $item) {
                if (!is_array($item)) {
                    Security::jsonError(400, 'Invalid pet entry in batch.', 'BAD_REQUEST');
                }
                $petName = trim((string)($item['petName'] ?? ''));
                $species = trim((string)($item['species'] ?? ''));
                $breed = trim((string)($item['breed'] ?? ''));
                $colour = trim((string)($item['colour'] ?? ''));
                $sex = in_array($item['sex'] ?? '', ['Male', 'Female'], true) ? (string)$item['sex'] : 'Male';
                $isArv = ($item['isArvAdministered'] ?? 'No') === 'Yes' ? 'Yes' : 'No';
                $arvDate = trim((string)($item['arvDate'] ?? ''));

                if ($petName === '' || $species === '' || $breed === '' || $colour === '') {
                    Security::jsonError(400, 'Pet name, species, breed, and colour are required.', 'BAD_REQUEST');
                }
                // Validate ARV date within 365 days when administered
                if ($isArv === 'Yes' && $arvDate !== '') {
                    $ts = strtotime($arvDate);
                    if ($ts === false || $ts > time() || $ts < strtotime('-365 days')) {
                        Security::jsonError(400, "ARV vaccination date for {$petName} must be within the last 365 days.", 'INVALID_ARV_DATE');
                    }
                }

                // Block duplicate pet under same owner
                $dup = $pdo->prepare(
                    'SELECT 1 FROM pet_applications WHERE owner_id = ? AND LOWER(pet_name) = LOWER(?) AND LOWER(species) = LOWER(?) AND LOWER(breed) = LOWER(?) LIMIT 1'
                );
                $dup->execute([$actor['id'], $petName, $species, $breed]);
                if ($dup->fetch()) {
                    Security::jsonError(409, "Duplicate pet entry: \"{$petName}\" ({$species} - {$breed}) is already registered under your account.", 'DUPLICATE_PET');
                }

                $petId = 'pet-' . Security::uuidV4();
                $seq = random_int(10000, 99999);
                $refNo = sprintf('TRICHY-%d-Z%s-%05d', $year, $actor['zone'], $seq);

                $ins = $pdo->prepare(
                    'INSERT INTO pet_applications (
                       id, reference_no, owner_id, zone, ward_no, status, lifecycle_status,
                       valid_until, renewal_count, pet_name, species, identification_mark, breed,
                       colour, sex, age_years, age_months, is_sterilized, is_adopted_from_street,
                       is_microchipped, microchip_number, is_arv_administered, arv_date,
                       last_deworming_date, other_vaccination, previous_license_no,
                       govt_dispensary_name, vet_doctor_name, vet_doctor_mobile, vet_council_number,
                       address_proof_type, address_proof_number
                     ) VALUES (?,?,?,?,?,\'Pending Verification\',\'Active\',?,0,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
                );
                $ins->execute([
                    $petId,
                    $refNo,
                    $actor['id'],
                    $actor['zone'],
                    $actor['ward_no'],
                    $validUntil,
                    $petName,
                    $species,
                    trim((string)($item['identificationMark'] ?? '')),
                    $breed,
                    $colour,
                    $sex,
                    trim((string)($item['ageYears'] ?? '0')),
                    trim((string)($item['ageMonths'] ?? '0')),
                    ($item['isSterilized'] ?? 'No') === 'Yes' ? 'Yes' : 'No',
                    ($item['isAdoptedFromStreet'] ?? 'No') === 'Yes' ? 'Yes' : 'No',
                    ($item['isMicrochipped'] ?? 'No') === 'Yes' ? 'Yes' : 'No',
                    trim((string)($item['microchipNumber'] ?? '')),
                    $isArv,
                    $arvDate,
                    trim((string)($item['lastDewormingDate'] ?? '')),
                    trim((string)($item['otherVaccination'] ?? '')),
                    trim((string)($item['previousLicenseNo'] ?? '')),
                    trim((string)($item['govtDispensaryName'] ?? '')),
                    trim((string)($item['vetDoctorName'] ?? '')),
                    trim((string)($item['vetDoctorMobile'] ?? '')),
                    trim((string)($item['vetCouncilNumber'] ?? '')),
                    trim((string)($item['addressProofType'] ?? '')),
                    trim((string)($item['addressProofNumber'] ?? '')),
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
                        $attIns = $pdo->prepare(
                            'INSERT INTO pet_attachments (
                               attachment_id, pet_id, doc_type, original_name, mime_type,
                               file_size, sha256_hex, storage_relpath, uploaded_by
                             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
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
                            $actor['id'],
                        ]);
                    }
                }

                $ids[] = $petId;
            }
            return $ids;
        });

        Security::json(201, ['ok' => true, 'createdIds' => $createdIds]);
    }

    public static function review(string $petId): never
    {
        Security::assertSameOriginForMutation();
        $actor = AuthService::requireActor();
        Rbac::requireApprover($actor);

        $pet = self::fetchPetOrFail($petId);
        Rbac::assertCanAccessPet($actor, $pet);

        $body = Security::readJsonBody();
        $status = (string)($body['status'] ?? '');
        $note = trim((string)($body['note'] ?? ''));
        if (!in_array($status, ['Approved', 'Action Needed'], true)) {
            Security::jsonError(400, 'Status must be Approved or Action Needed.', 'BAD_REQUEST');
        }

        $pdo = Database::pdo();
        $validUntil = $status === 'Approved' ? gmdate('Y-m-d', strtotime('+1 year')) : (string)$pet['valid_until'];
        $upd = $pdo->prepare('UPDATE pet_applications SET status = ?, review_note = ?, valid_until = ? WHERE id = ?');
        $upd->execute([$status, $note, $validUntil, $petId]);

        $licence = null;
        if ($status === 'Approved') {
            $licence = LicenceController::issueForApprovedPet($petId, $actor, $note, (string)$pet['status']);
        }

        Security::json(200, ['ok' => true, 'status' => $status, 'licence' => $licence]);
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

        $body = Security::readJsonBody();
        $arvDate = trim((string)($body['arvDate'] ?? ''));
        $ts = strtotime($arvDate);
        if ($arvDate === '' || $ts === false || $ts > time() || $ts < strtotime('-365 days')) {
            Security::jsonError(400, 'Updated ARV vaccination date must be within the last 365 days.', 'INVALID_ARV_DATE');
        }

        Database::transaction(static function (PDO $pdo) use ($petId, $actor, $body, $arvDate, $pet): void {
            $nextCount = ((int)$pet['renewal_count']) + 1;
            $upd = $pdo->prepare(
                "UPDATE pet_applications
                 SET is_arv_administered = 'Yes', arv_date = ?, vet_doctor_name = ?, vet_council_number = ?,
                     status = 'Pending Verification', renewal_count = ?, review_note = ?
                 WHERE id = ?"
            );
            $upd->execute([
                $arvDate,
                trim((string)($body['vetDoctorName'] ?? $pet['vet_doctor_name'])),
                trim((string)($body['vetCouncilNumber'] ?? $pet['vet_council_number'])),
                $nextCount,
                "Annual renewal #{$nextCount} submitted for veterinary verification.",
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
                       attachment_id, pet_id, doc_type, original_name, mime_type,
                       file_size, sha256_hex, storage_relpath, uploaded_by
                     ) VALUES (?, ?, \'rabiesCert\', ?, ?, ?, ?, ?, ?)'
                );
                $attIns->execute([
                    $stored['attachmentId'],
                    $petId,
                    $stored['originalName'],
                    $stored['mimeType'],
                    $stored['size'],
                    $stored['sha256'],
                    $stored['relPath'],
                    $actor['id'],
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

        $body = Security::readJsonBody();
        $status = (string)($body['lifecycleStatus'] ?? '');
        $note = trim((string)($body['lifecycleNote'] ?? ''));
        if (!in_array($status, ['Active', 'Lost', 'Deceased'], true)) {
            Security::jsonError(400, 'Invalid lifecycle status.', 'BAD_REQUEST');
        }

        $upd = Database::pdo()->prepare('UPDATE pet_applications SET lifecycle_status = ?, lifecycle_note = ? WHERE id = ?');
        $upd->execute([$status, $note, $petId]);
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
        $recStmt = $pdo->prepare("SELECT * FROM users WHERE mobile_number = ? AND role = 'Pet Owner' AND active = 1 LIMIT 1");
        $recStmt->execute([$toMobile]);
        $recipient = $recStmt->fetch();
        if (!is_array($recipient)) {
            Security::jsonError(404, 'No registered Pet Owner account found with that mobile number.', 'NOT_FOUND');
        }

        $pend = $pdo->prepare("SELECT 1 FROM ownership_transfers WHERE pet_id = ? AND status = 'PENDING' LIMIT 1");
        $pend->execute([$petId]);
        if ($pend->fetch()) {
            Security::jsonError(409, 'An ownership transfer request is already pending verification.', 'TRANSFER_PENDING');
        }

        Database::transaction(static function (PDO $pdo) use ($petId, $actor, $recipient, $reason, $body): void {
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
                       attachment_id, pet_id, doc_type, original_name, mime_type,
                       file_size, sha256_hex, storage_relpath, uploaded_by
                     ) VALUES (?, ?, \'transferNoc\', ?, ?, ?, ?, ?, ?)'
                )->execute([
                    $nocId,
                    $petId,
                    $stored['originalName'],
                    $stored['mimeType'],
                    $stored['size'],
                    $stored['sha256'],
                    $stored['relPath'],
                    $actor['id'],
                ]);
            }
            $pdo->prepare(
                'INSERT INTO ownership_transfers (transfer_id, pet_id, from_owner_id, to_owner_id, reason, noc_attachment_id, status)
                 VALUES (?, ?, ?, ?, ?, ?, \'PENDING\')'
            )->execute(['trf-' . Security::uuidV4(), $petId, $actor['id'], $recipient['id'], $reason, $nocId]);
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
        $note = trim((string)($body['note'] ?? ''));
        if (!in_array($decision, ['approve', 'reject'], true)) {
            Security::jsonError(400, 'Decision must be approve or reject.', 'BAD_REQUEST');
        }

        $pdo = Database::pdo();
        $trStmt = $pdo->prepare("SELECT * FROM ownership_transfers WHERE pet_id = ? AND status = 'PENDING' LIMIT 1");
        $trStmt->execute([$petId]);
        $transfer = $trStmt->fetch();
        if (!is_array($transfer)) {
            Security::jsonError(404, 'No pending transfer request found for this pet.', 'NOT_FOUND');
        }

        Database::transaction(static function (PDO $pdo) use ($transfer, $decision, $note, $actor, $petId): void {
            $newStatus = $decision === 'approve' ? 'APPROVED' : 'REJECTED';
            $pdo->prepare(
                'UPDATE ownership_transfers SET status = ?, resolved_at = UTC_TIMESTAMP(3), resolved_by_id = ?, resolution_note = ? WHERE transfer_id = ?'
            )->execute([$newStatus, $actor['id'], $note, $transfer['transfer_id']]);

            if ($decision === 'approve') {
                $toStmt = $pdo->prepare('SELECT zone, ward_no FROM users WHERE id = ? LIMIT 1');
                $toStmt->execute([$transfer['to_owner_id']]);
                $toUser = $toStmt->fetch();
                $pdo->prepare('UPDATE pet_applications SET owner_id = ?, zone = ?, ward_no = ?, review_note = ? WHERE id = ?')
                    ->execute([$transfer['to_owner_id'], $toUser['zone'], $toUser['ward_no'], $note ?: 'Ownership transfer approved.', $petId]);
            }
        });

        // If an official licence exists and transfer was approved, issue amended licence version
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

        $bytes = StorageService::readVerifiedFile((string)$row['storage_relpath'], (string)$row['sha256_hex'], (int)$row['file_size']);
        header('Content-Type: ' . $row['mime_type']);
        header('Content-Disposition: inline; filename="' . basename((string)$row['original_name']) . '"');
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
        $attStmt = $pdo->prepare('SELECT attachment_id, doc_type, original_name, mime_type, file_size FROM pet_attachments WHERE pet_id = ? ORDER BY uploaded_at DESC');
        $attStmt->execute([$row['id']]);
        $attachments = [
            'ownerPhoto' => null,
            'addressProof' => null,
            'petPhoto' => null,
            'rabiesCert' => null,
            'sterilizationCert' => null,
        ];
        foreach ($attStmt->fetchAll() as $a) {
            $dt = (string)$a['doc_type'];
            if (array_key_exists($dt, $attachments) && $attachments[$dt] === null) {
                $attachments[$dt] = [
                    'name' => $a['original_name'],
                    'type' => $a['mime_type'],
                    'size' => (int)$a['file_size'],
                    'dataUrl' => '/api/attachments/' . rawurlencode((string)$a['attachment_id']),
                ];
            }
        }

        return [
            'id' => $row['id'],
            'referenceNo' => $row['reference_no'],
            'ownerId' => $row['owner_id'],
            'ownerName' => $row['owner_name'] ?? '',
            'ownerMobile' => $row['owner_mobile'] ?? '',
            'zone' => $row['zone'],
            'wardNo' => $row['ward_no'],
            'status' => $row['status'],
            'lifecycleStatus' => $row['lifecycle_status'],
            'lifecycleNote' => $row['lifecycle_note'],
            'reviewNote' => $row['review_note'],
            'submittedAt' => $row['submitted_at'],
            'validUntil' => $row['valid_until'],
            'renewalCount' => (int)$row['renewal_count'],
            'petName' => $row['pet_name'],
            'species' => $row['species'],
            'identificationMark' => $row['identification_mark'],
            'breed' => $row['breed'],
            'colour' => $row['colour'],
            'sex' => $row['sex'],
            'ageYears' => $row['age_years'],
            'ageMonths' => $row['age_months'],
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
