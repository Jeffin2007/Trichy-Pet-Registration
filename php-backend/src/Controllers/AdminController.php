<?php
declare(strict_types=1);

namespace Tcmc\PetLicence\Controllers;

use Tcmc\PetLicence\AuditService;
use Tcmc\PetLicence\AuthService;
use Tcmc\PetLicence\Database;
use Tcmc\PetLicence\RateLimiter;
use Tcmc\PetLicence\Rbac;
use Tcmc\PetLicence\Security;

final class AdminController
{
    public static function overview(): never
    {
        $actor = AuthService::requireActor();
        Rbac::requireRole($actor, ['Admin']);

        $pdo = Database::pdo();
        $stats = $pdo->query(
            "SELECT
               COUNT(*) AS total_pets,
               SUM(CASE WHEN status = 'Approved' THEN 1 ELSE 0 END) AS approved_pets,
               SUM(CASE WHEN status = 'Pending Verification' THEN 1 ELSE 0 END) AS pending_pets,
               SUM(CASE WHEN status = 'Action Needed' THEN 1 ELSE 0 END) AS action_needed_pets,
               SUM(CASE WHEN lifecycle_status = 'Lost' THEN 1 ELSE 0 END) AS lost_pets
             FROM pet_applications"
        )->fetch();

        $byZone = $pdo->query(
            'SELECT zone, COUNT(*) AS total FROM pet_applications GROUP BY zone ORDER BY zone ASC'
        )->fetchAll();

        Security::json(200, ['stats' => $stats, 'byZone' => $byZone]);
    }

    public static function listUsers(): never
    {
        $actor = AuthService::requireActor();
        Rbac::requireRole($actor, ['Admin']);

        $rows = Database::pdo()
            ->query('SELECT * FROM users ORDER BY created_at DESC')
            ->fetchAll();
        Security::json(200, ['users' => array_map([AuthService::class, 'formatPublicUser'], $rows)]);
    }

    public static function createOfficial(): never
    {
        Security::assertSameOriginForMutation();
        $actor = AuthService::requireActor();
        Rbac::requireApproverManager($actor);

        $body = Security::readJsonBody();
        $title = in_array($body['title'] ?? '', ['Mr', 'Mrs', 'Miss'], true) ? (string)$body['title'] : 'Mr';
        $name = trim((string)($body['ownerName'] ?? ''));
        $mobile = preg_replace('/\D/', '', (string)($body['mobileNumber'] ?? '')) ?? '';
        $email = strtolower(trim((string)($body['email'] ?? '')));
        $zone = trim((string)($body['zone'] ?? ''));
        $wardNo = trim((string)($body['wardNo'] ?? ''));
        $pin = (string)($body['pin'] ?? '');
        $designation = trim((string)($body['designation'] ?? "Veterinary Officer, Zone {$zone}"));
        $canApprove = !isset($body['canApproveLicences']) || (bool)$body['canApproveLicences'];

        if (
            $name === '' || mb_strlen($name) > 140 ||
            !preg_match('/^[6-9]\d{9}$/', $mobile) ||
            !filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 160 ||
            !preg_match('/^\d{6}$/', $pin) ||
            $zone === '' || $wardNo === ''
        ) {
            Security::jsonError(400, 'Valid official name, 10-digit mobile, email, Zone/Ward, and 6-digit PIN are required.', 'BAD_REQUEST');
        }

        $pdo = Database::pdo();
        $wardCheck = $pdo->prepare('SELECT 1 FROM wards WHERE ward_no = ? AND zone_id = ? LIMIT 1');
        $wardCheck->execute([(int)$wardNo, $zone]);
        if (!$wardCheck->fetch()) {
            Security::jsonError(400, 'Selected Ward does not belong to the selected Tiruchirappalli Zone.', 'INVALID_WARD');
        }

        $dup = $pdo->prepare('SELECT 1 FROM users WHERE mobile_number = ? OR LOWER(email) = LOWER(?) LIMIT 1');
        $dup->execute([$mobile, $email]);
        if ($dup->fetch()) {
            Security::jsonError(409, 'Mobile number or email is already registered.', 'DUPLICATE_USER');
        }

        $id = 'usr-official-' . Security::uuidV4();
        $stmt = $pdo->prepare(
            'INSERT INTO users (
               id, role, active, can_approve_licences, can_manage_approvers, designation,
               title, owner_name, mobile_number, email, pin_hash,
               zone, ward_no, street_name, door_no, locality_building_name, pin_code
             ) VALUES (?, \'Official\', TRUE, ?, FALSE, ?, ?, ?, ?, ?, ?, ?, ?, \'Corporation Veterinary Dispensary\', \'1\', ?, \'620001\')'
        );
        $stmt->bindValue(1, $id);
        $stmt->bindValue(2, $canApprove, \PDO::PARAM_BOOL);
        $stmt->bindValue(3, $designation);
        $stmt->bindValue(4, $title);
        $stmt->bindValue(5, $name);
        $stmt->bindValue(6, $mobile);
        $stmt->bindValue(7, $email);
        $stmt->bindValue(8, AuthService::hashPin($pin));
        $stmt->bindValue(9, $zone);
        $stmt->bindValue(10, $wardNo);
        $stmt->bindValue(11, "Zone {$zone} Veterinary Office");
        $stmt->execute();

        AuditService::append(
            'SYSTEM-RBAC',
            'SYSTEM-RBAC',
            'SYSTEM-RBAC',
            'APPROVER_AUTHORISED',
            "{$actor['owner_name']} ({$actor['id']})",
            (string)$actor['role'],
            ['userId' => $id, 'role' => 'Official', 'zone' => $zone, 'canApproveLicences' => $canApprove]
        );

        $rowStmt = $pdo->prepare('SELECT * FROM users WHERE id = ? LIMIT 1');
        $rowStmt->execute([$id]);
        $row = $rowStmt->fetch();
        Security::json(201, ['user' => AuthService::formatPublicUser($row)]);
    }

    public static function setUserActive(string $userId): never
    {
        Security::assertSameOriginForMutation();
        $actor = AuthService::requireActor();
        Rbac::requireApproverManager($actor);

        if ($userId === (string)$actor['id']) {
            Security::jsonError(400, 'Administrators cannot disable their own active account.', 'BAD_REQUEST');
        }
        $body = Security::readJsonBody();
        $active = (bool)($body['active'] ?? false);
        $reason = trim((string)($body['reason'] ?? ($active ? 'Account re-enabled' : 'Account disabled by Admin')));

        $pdo = Database::pdo();
        $upd = $pdo->prepare('UPDATE users SET active = ?, updated_at = NOW() WHERE id = ?');
        $upd->bindValue(1, $active, \PDO::PARAM_BOOL);
        $upd->bindValue(2, $userId);
        $upd->execute();
        if (!$active) {
            AuthService::revokeAllSessionsForUser($userId);
        }

        AuditService::append(
            'SYSTEM-RBAC',
            'SYSTEM-RBAC',
            'SYSTEM-RBAC',
            $active ? 'APPROVER_AUTHORISED' : 'APPROVER_REVOKED',
            "{$actor['owner_name']} ({$actor['id']})",
            (string)$actor['role'],
            ['userId' => $userId, 'active' => $active, 'reason' => $reason]
        );
        Security::json(200, ['ok' => true, 'userId' => $userId, 'active' => $active]);
    }

    public static function listStreets(): never
    {
        $zone = trim((string)($_GET['zone'] ?? ''));
        $ward = (int)($_GET['wardNo'] ?? 0);
        $pdo = Database::pdo();
        if ($zone !== '') {
            $stmt = $pdo->prepare('SELECT DISTINCT street_name FROM streets WHERE zone_id = ? AND (ward_no = 0 OR ward_no = ?) ORDER BY street_name ASC');
            $stmt->execute([$zone, $ward]);
            $rows = $stmt->fetchAll();
            Security::json(200, ['streets' => array_column($rows, 'street_name')]);
        }
        $rows = $pdo->query('SELECT id, zone_id, ward_no, street_name FROM streets ORDER BY zone_id, street_name')->fetchAll();
        Security::json(200, ['streets' => $rows]);
    }

    public static function addStreet(): never
    {
        Security::assertSameOriginForMutation();
        $actor = AuthService::requireActor();
        Rbac::requireRole($actor, ['Admin', 'Official', 'Pet Owner']);
        RateLimiter::enforce('streets-add', (string)$actor['id'], 5, 3600);

        $body = Security::readJsonBody();
        $zone = trim((string)($body['zone'] ?? ''));
        $ward = (int)($body['wardNo'] ?? 0);
        $street = trim((string)($body['streetName'] ?? ''));
        if ($zone === '' || mb_strlen($street) < 2 || mb_strlen($street) > 120) {
            Security::jsonError(400, 'Valid Zone and street name (2–120 characters) are required.', 'BAD_REQUEST');
        }
        if (preg_match('/[<>"\';`]/', $street)) {
            Security::jsonError(400, 'Street name contains invalid characters.', 'BAD_REQUEST');
        }

        $pdo = Database::pdo();
        if ($ward > 0) {
            $chk = $pdo->prepare('SELECT 1 FROM wards WHERE ward_no = ? AND zone_id = ? LIMIT 1');
            $chk->execute([$ward, $zone]);
        } else {
            $chk = $pdo->prepare('SELECT 1 FROM zones WHERE zone_id = ? LIMIT 1');
            $chk->execute([$zone]);
        }
        if (!$chk->fetch()) {
            Security::jsonError(400, 'Invalid Tiruchirappalli Zone or Ward.', 'INVALID_WARD');
        }

        $pdo->prepare(
            'INSERT INTO streets (zone_id, ward_no, street_name, created_by)
             VALUES (?, ?, ?, ?)
             ON CONFLICT (zone_id, ward_no, street_name) DO NOTHING'
        )->execute([$zone, $ward, $street, $actor['id']]);
        Security::json(201, ['ok' => true]);
    }

    public static function verifyAudit(): never
    {
        $actor = AuthService::requireActor();
        Rbac::requireApproverManager($actor);
        Security::json(200, AuditService::verifyChain());
    }
}
