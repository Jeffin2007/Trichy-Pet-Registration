#!/usr/bin/env php
<?php
declare(strict_types=1);

/**
 * CLI-only Bootstrap Utility for Tiruchirappalli City Municipal Corporation
 * Creates the initial Municipal Administrator or Zone Veterinary Officer account
 * with Argon2id/Bcrypt hashed PIN (no hardcoded credentials in SQL).
 *
 * Usage:
 *   php cli/bootstrap_admin.php --role=Admin --mobile=9842400001 --pin=YOUR_PIN --name="Dr. M. Selvakumar" --designation="City Health Officer"
 *   php cli/bootstrap_admin.php --role=Official --zone="Zone 1" --ward=1 --mobile=9842400011 --pin=YOUR_PIN --name="Dr. R. Kavitha" --designation="Veterinary Officer - Zone 1"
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
$zone = trim((string)($opts['zone'] ?? 'Zone 1'));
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
if (strlen($pin) < 4 || strlen($pin) > 12) {
    fwrite(STDERR, "Error: --pin must be 4 to 12 characters.\n");
    exit(1);
}
if ($name === '') {
    fwrite(STDERR, "Error: --name is required.\n");
    exit(1);
}

$pdo = Database::pdo();
$check = $pdo->prepare('SELECT id FROM users WHERE mobile_number = ? LIMIT 1');
$check->execute([$mobile]);
if ($check->fetch()) {
    fwrite(STDERR, "Error: An account with mobile {$mobile} already exists.\n");
    exit(1);
}

$id = ($role === 'Admin' ? 'adm-' : 'off-') . Security::uuidV4();
$pinHash = AuthService::hashPin($pin);
$canApprove = 1;
$canManage = $role === 'Admin' ? 1 : 0;

$stmt = $pdo->prepare(
    'INSERT INTO users (
       id, role, active, can_approve_licences, can_manage_approvers,
       title, owner_name, designation, mobile_number, email, pin_hash,
       zone, ward_no, street_name, door_no, locality_building_name, pin_code
     ) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
);
$stmt->execute([
    $id,
    $role,
    $canApprove,
    $canManage,
    'Dr',
    $name,
    $designation,
    $mobile,
    $email ?: null,
    $pinHash,
    $zone,
    $ward,
    'Bharathidasan Salai',
    'Corporation Main Office',
    'Cantonment',
    '620001',
]);

echo "Created {$role} account successfully:\n";
echo "  ID:          {$id}\n";
echo "  Name:        {$name}\n";
echo "  Designation: {$designation}\n";
echo "  Mobile:      {$mobile}\n";
echo "  Zone/Ward:   {$zone} / Ward {$ward}\n";
