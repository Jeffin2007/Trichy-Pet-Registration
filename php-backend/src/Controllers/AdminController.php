<?php
declare(strict_types=1);

namespace Tcmc\PetLicence\Controllers;

use Tcmc\PetLicence\AuditService;
use Tcmc\PetLicence\AuthService;
use Tcmc\PetLicence\Database;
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

        if ($name === '' || strlen($mobile) !== 10 || !filter_var($email, FILTER_VALIDATE_EMAIL) || !preg_match('/^\d{6}$/', $pin)) {
            Security::jsonError(400, 'Valid official name, 10-digit mobile, email, and 6-digit PIN are required.', 'BAD_REQUEST');
        }

        $pdo = Database::pdo();
        $dup = $pdo->prepare('SELECT 1 FROM users WHERE mobile_number = ? OR email = ? LIMIT 1');
        $dup->execute([$mobile, $email]);
        if ($dup->fetch()) {
            Security::jsonError(409, 'Mobile number or email is already registered.', 'DUPLICATE_USER');
        }

        $id = 'usr-official-' . Security::uuidV4();
        $pdo->prepare(
            'INSERT INTO users (
               id, role, can_approve_licences, can_manage_approvers, designation,
               title, owner_name, mobile_number, email, pin_hash,
               state, zone, ward_no, street_name, door_no, locality_building_name, pin_code, active
             ) VALUES (?, \'Official\', ?, 0, ?, ?, ?, ?, ?, ?, \'Tamilnadu / தமிழ்நாடு\', ?, ?, \'Corporation Veterinary Dispensary\', \'1\', ?, \'620001\', 1)'
        )->execute([
            $id,
            $canApprove ? 1 : 0,
            $designation,
            $title,
            $name,
            $mobile,
            $email,
            AuthService::hashPin($pin),
            $zone,
            $wardNo,
            "Zone {$zone} Veterinary Office",
        ]);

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
        $pdo->prepare('UPDATE users SET active = ? WHERE id = ?')->execute([$active ? 1 : 0, $userId]);
        if (!$active) {
            AuthService::revokeAllSessionsForUser($userId, $reason);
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
        $ward = trim((string)($_GET['wardNo'] ?? ''));
        $pdo = Database::pdo();
        if ($zone !== '') {
            $stmt = $pdo->prepare('SELECT DISTINCT street_name FROM streets WHERE zone_id = ? AND (ward_no = \'\' OR ward_no = ?) ORDER BY street_name ASC');
            $stmt->execute([$zone, $ward]);
            $rows = $stmt->fetchAll();
            Security::json(200, ['streets' => array_column($rows, 'street_name')]);
        }
        $rows = $pdo->query('SELECT street_id, zone_id, ward_no, street_name FROM streets ORDER BY zone_id, street_name')->fetchAll();
        Security::json(200, ['streets' => $rows]);
    }

    public static function addStreet(): never
    {
        Security::assertSameOriginForMutation();
        $actor = AuthService::requireActor();
        Rbac::requireRole($actor, ['Admin', 'Official']);

        $body = Security::readJsonBody();
        $zone = trim((string)($body['zone'] ?? ''));
        $ward = trim((string)($body['wardNo'] ?? ''));
        $street = trim((string)($body['streetName'] ?? ''));
        if ($zone === '' || $street === '') {
            Security::jsonError(400, 'Zone and street name are required.', 'BAD_REQUEST');
        }

        $pdo = Database::pdo();
        $pdo->prepare('INSERT IGNORE INTO streets (zone_id, ward_no, street_name, created_by) VALUES (?, ?, ?, ?)')
            ->execute([$zone, $ward, $street, $actor['id']]);
        Security::json(201, ['ok' => true]);
    }

    public static function verifyAudit(): never
    {
        $actor = AuthService::requireActor();
        Rbac::requireApproverManager($actor);
        Security::json(200, AuditService::verifyChain());
    }
}
