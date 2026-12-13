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
        RateLimiter::enforce('auth-login-ip', Security::clientIp(), 15, 60);

        $body = Security::readJsonBody();
        $mobile = preg_replace('/\D/', '', (string)($body['mobileNumber'] ?? '')) ?? '';
        $pin = (string)($body['pin'] ?? '');
        $role = isset($body['role']) ? (string)$body['role'] : null;

        if (strlen($mobile) !== 10 || !preg_match('/^\d{6}$/', $pin)) {
            Security::jsonError(400, 'Please enter a valid 10-digit mobile number and 6-digit PIN.', 'BAD_REQUEST');
        }
        RateLimiter::enforce('auth-login-acct', $mobile, 10, 300);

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

        if ($ownerName === '' || strlen($mobile) !== 10 || !filter_var($email, FILTER_VALIDATE_EMAIL) || !preg_match('/^\d{6}$/', $pin)) {
            Security::jsonError(400, 'Please provide valid name, 10-digit mobile, email, and 6-digit PIN.', 'BAD_REQUEST');
        }
        if ($zone === '' || $wardNo === '' || $streetName === '' || $doorNo === '' || strlen($pinCode) !== 6) {
            Security::jsonError(400, 'Complete Tiruchirappalli residential address (Zone, Ward, Street, Door No, 6-digit PIN code) is required.', 'BAD_REQUEST');
        }

        $pdo = Database::pdo();
        // Verify ward belongs to zone in official Trichy table
        $wardStmt = $pdo->prepare('SELECT 1 FROM wards WHERE ward_no = ? AND zone_id = ? LIMIT 1');
        $wardStmt->execute([$wardNo, $zone]);
        if (!$wardStmt->fetch()) {
            Security::jsonError(400, 'Selected Ward does not belong to the selected Tiruchirappalli Zone.', 'INVALID_WARD');
        }

        // Duplicate mobile / email check
        $dup = $pdo->prepare('SELECT mobile_number, email FROM users WHERE mobile_number = ? OR email = ? LIMIT 1');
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
               id, role, can_approve_licences, can_manage_approvers, designation,
               title, owner_name, mobile_number, email, pin_hash,
               state, zone, ward_no, street_name, door_no, locality_building_name, pin_code, active
             ) VALUES (?, \'Pet Owner\', 0, 0, \'Citizen\', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)'
        );
        $ins->execute([
            $userId,
            $title,
            $ownerName,
            $mobile,
            $email,
            AuthService::hashPin($pin),
            'Tamilnadu / தமிழ்நாடு',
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

        Security::json(201, AuthService::createSessionForUser($created));
    }

    public static function forgotPin(): never
    {
        Security::assertSameOriginForMutation();
        RateLimiter::enforce('auth-reset-ip', Security::clientIp(), 10, 300);

        $body = Security::readJsonBody();
        $mobile = preg_replace('/\D/', '', (string)($body['mobileNumber'] ?? '')) ?? '';
        $email = strtolower(trim((string)($body['email'] ?? '')));
        $newPin = isset($body['newPin']) ? (string)$body['newPin'] : null;

        if (strlen($mobile) !== 10 || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            Security::jsonError(400, 'Enter your registered 10-digit mobile number and email address.', 'BAD_REQUEST');
        }

        $pdo = Database::pdo();
        $stmt = $pdo->prepare('SELECT id FROM users WHERE mobile_number = ? AND email = ? AND active = 1 LIMIT 1');
        $stmt->execute([$mobile, $email]);
        $row = $stmt->fetch();
        if (!is_array($row)) {
            Security::jsonError(404, 'No active account matched that mobile number and email combination.', 'NOT_FOUND');
        }

        if ($newPin !== null && $newPin !== '') {
            if (!preg_match('/^\d{6}$/', $newPin)) {
                Security::jsonError(400, 'New PIN must be exactly 6 digits.', 'BAD_REQUEST');
            }
            $upd = $pdo->prepare('UPDATE users SET pin_hash = ? WHERE id = ?');
            $upd->execute([AuthService::hashPin($newPin), $row['id']]);
            // Revoke all existing sessions on PIN reset
            AuthService::revokeAllSessionsForUser((string)$row['id'], 'PIN reset');
            Security::json(200, ['ok' => true, 'message' => 'Your 6-digit login PIN has been updated. Please sign in.']);
        }

        Security::json(200, ['ok' => true, 'message' => 'Account verified. Enter your new 6-digit PIN.']);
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
        if ($actor !== null && !empty($actor['session_id'])) {
            AuthService::revokeSession((string)$actor['session_id'], 'User logout');
        }
        AuthService::clearSessionCookie();
        Security::json(200, ['ok' => true]);
    }

    public static function revokeAll(): never
    {
        Security::assertSameOriginForMutation();
        $actor = AuthService::requireActor();
        $count = AuthService::revokeAllSessionsForUser((string)$actor['id'], 'User revoked all sessions');
        AuthService::clearSessionCookie();
        Security::json(200, ['ok' => true, 'revokedCount' => $count]);
    }

    public static function checkOwnerByMobile(): never
    {
        AuthService::requireActor();
        $mobile = preg_replace('/\D/', '', (string)($_GET['mobile'] ?? '')) ?? '';
        if (strlen($mobile) !== 10) {
            Security::jsonError(400, 'Valid 10-digit mobile number required.', 'BAD_REQUEST');
        }
        $stmt = Database::pdo()->prepare(
            "SELECT id, title, owner_name, zone, ward_no FROM users WHERE mobile_number = ? AND role = 'Pet Owner' AND active = 1 LIMIT 1"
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
