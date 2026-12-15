#!/usr/bin/env php
<?php
declare(strict_types=1);

/**
 * CLI-only Bootstrap Utility for Tiruchirappalli City Municipal Corporation
 * Creates the initial Municipal Administrator or Zone Veterinary Officer account
 * with Argon2id/Bcrypt hashed PIN (no hardcoded credentials in SQL).
 *
 * Usage:
 *   php cli/bootstrap_admin.php --role=Admin --mobile=9842400001 --pin=YOUR_6_DIGIT_PIN --name="Dr. M. Selvakumar" --designation="City Health Officer"
 *   php cli/bootstrap_admin.php --role=Official --zone=1 --ward=1 --mobile=9842400011 --pin=YOUR_6_DIGIT_PIN --name="Dr. R. Kavitha" --designation="Veterinary Officer - Zone 1"
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit("Forbidden: CLI only.\n");
}

spl_autoload_register(static function (string $class): void {
    $prefix = 'Tcmc\\PetLicence\\';
    if (!str_starts_with($class, $prefix)) {
        return;
    }
    $rel = str_replace('\\', DIRECTORY_SEPARATOR, substr($class, strlen($prefix)));
    $file = dirname(__DIR__) . DIRECTORY_SEPARATOR . 'src' . DIRECTORY_SEPARATOR . $rel . '.php';
    if (is_file($file)) {
        require_once $file;
    }
});

use Tcmc\PetLicence\AuthService;
use Tcmc\PetLicence\Config;
use Tcmc\PetLicence\Database;
use Tcmc\PetLicence\Security;

Config::loadEnv();

$opts = getopt('', [
    'role:',
    'mobile:',
    'pin:',
    'name:',
    'designation::',
    'zone::',
    'ward::',
    'email::',
]);

$role = (string)($opts['role'] ?? '');
$mobile = preg_replace('/\D+/', '', (string)($opts['mobile'] ?? '')) ?? '';
$pin = trim((string)($opts['pin'] ?? ''));
$name = trim((string)($opts['name'] ?? ''));
$designation = trim((string)($opts['designation'] ?? ($role === 'Admin' ? 'City Health Officer' : 'Veterinary Officer')));
$zoneRaw = trim((string)($opts['zone'] ?? '1'));
$zone = preg_replace('/^zone\s*/i', '', $zoneRaw) ?? $zoneRaw;
$ward = (int)($opts['ward'] ?? 1);
$email = trim((string)($opts['email'] ?? ''));

if (!in_array($role, ['Admin', 'Official'], true)) {
    fwrite(STDERR, "Error: --role must be 'Admin' or 'Official'.\n");
    exit(1);
}
if (!preg_match('/^[6-9]\d{9}$/', $mobile)) {
    fwrite(STDERR, "Error: --mobile must be a valid 10-digit Indian mobile number.\n");
    exit(1);
}
if (!preg_match('/^\d{6}$/', $pin)) {
    fwrite(STDERR, "Error: --pin must be exactly 6 numeric digits (matching portal sign-in).\n");
    exit(1);
}
if ($name === '') {
    fwrite(STDERR, "Error: --name is required.\n");
    exit(1);
}

$pdo = Database::pdo();
$wardCheck = $pdo->prepare('SELECT 1 FROM wards WHERE ward_no = ? AND zone_id = ? LIMIT 1');
$wardCheck->execute([$ward, $zone]);
if (!$wardCheck->fetch()) {
    fwrite(STDERR, "Error: --zone={$zone} and --ward={$ward} is not a valid Tiruchirappalli Zone/Ward pair.\n");
    exit(1);
}
$check = $pdo->prepare('SELECT id FROM users WHERE mobile_number = ? LIMIT 1');
$check->execute([$mobile]);
if ($check->fetch()) {
    fwrite(STDERR, "Error: An account with mobile {$mobile} already exists.\n");
    exit(1);
}

$id = ($role === 'Admin' ? 'adm-' : 'off-') . Security::uuidV4();
$pinHash = AuthService::hashPin($pin);
$canApprove = true;
$canManage = $role === 'Admin';

$stmt = $pdo->prepare(
    'INSERT INTO users (
       id, role, active, can_approve_licences, can_manage_approvers,
       title, owner_name, designation, mobile_number, email, pin_hash,
       zone, ward_no, street_name, door_no, locality_building_name, pin_code
     ) VALUES (?, ?, TRUE, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
);
$stmt->bindValue(1, $id);
$stmt->bindValue(2, $role);
$stmt->bindValue(3, $canApprove, \PDO::PARAM_BOOL);
$stmt->bindValue(4, $canManage, \PDO::PARAM_BOOL);
$stmt->bindValue(5, 'Dr');
$stmt->bindValue(6, $name);
$stmt->bindValue(7, $designation);
$stmt->bindValue(8, $mobile);
$stmt->bindValue(9, $email ?: null);
$stmt->bindValue(10, $pinHash);
$stmt->bindValue(11, $zone);
$stmt->bindValue(12, (string)$ward);
$stmt->bindValue(13, 'Bharathidasan Salai');
$stmt->bindValue(14, 'Corporation Main Office');
$stmt->bindValue(15, 'Cantonment');
$stmt->bindValue(16, '620001');
$stmt->execute();

echo "Created {$role} account successfully:\n";
echo "  ID:          {$id}\n";
echo "  Name:        {$name}\n";
echo "  Designation: {$designation}\n";
echo "  Mobile:      {$mobile}\n";
echo "  Zone/Ward:   {$zone} / Ward {$ward}\n";
