<?php
declare(strict_types=1);

namespace Tcmc\PetLicence\Controllers;

use Tcmc\PetLicence\AuthService;
use Tcmc\PetLicence\Database;
use Tcmc\PetLicence\RateLimiter;
use Tcmc\PetLicence\Security;

final class AuthController
{
    public static function login(): never
    {
        Security::assertSameOriginForMutation();
        RateLimiter::enforce('auth-login-ip', Security::clientIp(), 15, 300);

        $body = Security::readJsonBody();
        $mobile = preg_replace('/\D/', '', (string)($body['mobileNumber'] ?? '')) ?? '';
        $pin = (string)($body['pin'] ?? '');
        $role = isset($body['role']) ? (string)$body['role'] : null;

        if (strlen($mobile) !== 10 || !preg_match('/^\d{6}$/', $pin)) {
            Security::jsonError(400, 'Please enter a valid 10-digit mobile number and 6-digit PIN.', 'BAD_REQUEST');
        }
        // Strict per-account brute-force protection for 6-digit PINs (5 attempts / 15 min)
        RateLimiter::enforce('auth-login-acct', $mobile, 5, 900);

        $result = AuthService::login($mobile, $pin, $role);
        Security::json(200, $result);
    }

    public static function register(): never
    {
        Security::assertSameOriginForMutation();
        RateLimiter::enforce('auth-register-ip', Security::clientIp(), 10, 300);

        $body = Security::readJsonBody();
        $title = in_array($body['title'] ?? '', ['Mr', 'Mrs', 'Miss'], true) ? (string)$body['title'] : 'Mr';
        $ownerName = trim((string)($body['ownerName'] ?? ''));
        $mobile = preg_replace('/\D/', '', (string)($body['mobileNumber'] ?? '')) ?? '';
        $email = strtolower(trim((string)($body['email'] ?? '')));
        $pin = (string)($body['pin'] ?? '');
        $addr = is_array($body['address'] ?? null) ? $body['address'] : [];

        $zone = trim((string)($addr['zone'] ?? ''));
        $wardNo = trim((string)($addr['wardNo'] ?? ''));
        $streetName = trim((string)($addr['streetName'] ?? ''));
        $doorNo = trim((string)($addr['doorNo'] ?? ''));
        $locality = trim((string)($addr['localityBuildingName'] ?? ''));
        $pinCode = preg_replace('/\D/', '', (string)($addr['pinCode'] ?? '')) ?? '';

        if (
            $ownerName === '' || mb_strlen($ownerName) > 140 ||
            !preg_match('/^[6-9]\d{9}$/', $mobile) ||
            !filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 160 ||
            !preg_match('/^\d{6}$/', $pin)
        ) {
            Security::jsonError(400, 'Please provide valid name, 10-digit mobile, email, and 6-digit PIN.', 'BAD_REQUEST');
        }
        if (
            $zone === '' || $wardNo === '' ||
            $streetName === '' || mb_strlen($streetName) > 160 ||
            $doorNo === '' || mb_strlen($doorNo) > 64 ||
            mb_strlen($locality) > 160 ||
            strlen($pinCode) !== 6
        ) {
            Security::jsonError(400, 'Complete Tiruchirappalli residential address (Zone, Ward, Street, Door No, 6-digit PIN code) is required.', 'BAD_REQUEST');
        }

        $pdo = Database::pdo();
        // Verify ward belongs to zone in official Trichy table
        $wardStmt = $pdo->prepare('SELECT 1 FROM wards WHERE ward_no = ? AND zone_id = ? LIMIT 1');
        $wardStmt->execute([(int)$wardNo, $zone]);
        if (!$wardStmt->fetch()) {
            Security::jsonError(400, 'Selected Ward does not belong to the selected Tiruchirappalli Zone.', 'INVALID_WARD');
        }

        // Duplicate mobile / email check
        $dup = $pdo->prepare('SELECT mobile_number, email FROM users WHERE mobile_number = ? OR LOWER(email) = LOWER(?) LIMIT 1');
        $dup->execute([$mobile, $email]);
        $existing = $dup->fetch();
        if (is_array($existing)) {
            if ($existing['mobile_number'] === $mobile) {
                Security::jsonError(409, 'This mobile number is already registered.', 'DUPLICATE_MOBILE');
            }
            Security::jsonError(409, 'This email address is already registered.', 'DUPLICATE_EMAIL');
        }

        // Public self-registration ALWAYS creates 'Pet Owner' with zero administrative/approval privileges
        $userId = 'usr-' . Security::uuidV4();
        $ins = $pdo->prepare(
            'INSERT INTO users (
               id, role, active, can_approve_licences, can_manage_approvers, designation,
               title, owner_name, mobile_number, email, pin_hash,
               zone, ward_no, street_name, door_no, locality_building_name, pin_code
             ) VALUES (?, \'Pet Owner\', TRUE, FALSE, FALSE, \'Citizen\', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        $ins->execute([
            $userId,
            $title,
            $ownerName,
            $mobile,
            $email,
            AuthService::hashPin($pin),
            $zone,
            $wardNo,
            $streetName,
            $doorNo,
            $locality,
            $pinCode,
        ]);

        $userStmt = $pdo->prepare('SELECT * FROM users WHERE id = ? LIMIT 1');
        $userStmt->execute([$userId]);
        $created = $userStmt->fetch();

        Security::json(201, ['ok' => true, 'user' => AuthService::formatPublicUser($created)]);
    }

    public static function me(): never
    {
        $actor = AuthService::requireActor();
        Security::json(200, ['user' => AuthService::formatPublicUser($actor)]);
    }

    public static function logout(): never
    {
        Security::assertSameOriginForMutation();
        $actor = AuthService::currentActor();
        if ($actor !== null && !empty($actor['jti'])) {
            AuthService::revokeSession((string)$actor['jti']);
        }
        AuthService::clearSessionCookie();
        Security::json(200, ['ok' => true]);
    }

    public static function revokeAll(): never
    {
        Security::assertSameOriginForMutation();
        $actor = AuthService::requireActor();
        $count = AuthService::revokeAllSessionsForUser((string)$actor['id']);
        AuthService::clearSessionCookie();
        Security::json(200, ['ok' => true, 'revokedCount' => $count]);
    }

    public static function checkOwnerByMobile(): never
    {
        $actor = AuthService::requireActor();
        // Prevent citizen mobile-number enumeration / directory harvesting
        RateLimiter::enforce('recipient-lookup-user', (string)$actor['id'], 10, 300);
        RateLimiter::enforce('recipient-lookup-ip', Security::clientIp(), 20, 300);

        $mobile = preg_replace('/\D/', '', (string)($_GET['mobile'] ?? '')) ?? '';
        if (!preg_match('/^[6-9]\d{9}$/', $mobile)) {
            Security::jsonError(400, 'Valid 10-digit mobile number required.', 'BAD_REQUEST');
        }
        $stmt = Database::pdo()->prepare(
            "SELECT id, title, owner_name, zone, ward_no FROM users WHERE mobile_number = ? AND role = 'Pet Owner' AND active = TRUE LIMIT 1"
        );
        $stmt->execute([$mobile]);
        $row = $stmt->fetch();
        if (!is_array($row)) {
            Security::json(404, ['found' => false]);
        }
        Security::json(200, [
            'found' => true,
            'recipient' => [
                'id' => $row['id'],
                'title' => $row['title'],
                'ownerName' => $row['owner_name'],
                'zone' => $row['zone'],
                'wardNo' => $row['ward_no'],
            ],
        ]);
    }
}
