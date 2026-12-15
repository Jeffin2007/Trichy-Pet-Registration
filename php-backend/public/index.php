<?php
declare(strict_types=1);

/**
 * Tiruchirappalli City Municipal Corporation — Pet Registration & Licence PHP API Router
 * Deployed on https://www.smarttrichy.in/
 */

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

use Tcmc\PetLicence\Config;
use Tcmc\PetLicence\Controllers\AdminController;
use Tcmc\PetLicence\Controllers\AuthController;
use Tcmc\PetLicence\Controllers\LicenceController;
use Tcmc\PetLicence\Controllers\PetController;
use Tcmc\PetLicence\Security;

Config::loadEnv();
Security::sendSecurityHeaders();

$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
if ($method === 'OPTIONS') {
    http_response_code(204);
    exit;
}

$rawPath = (string)parse_url((string)($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH);
// Strip optional deployment subfolder prefix (e.g. /pet-registration) before /api/
$apiPos = strpos($rawPath, '/api/');
$path = $apiPos !== false ? substr($rawPath, $apiPos) : $rawPath;
$path = rtrim($path, '/') ?: '/';

try {
    // --- Health & Backend Capability Probe ---
    if ($method === 'GET' && $path === '/api/health') {
        Security::json(200, ['ok' => true, 'backend' => 'php-pgsql']);
    }

    // --- Authentication ---
    if ($method === 'POST' && $path === '/api/auth/login') {
        AuthController::login();
    }
    if ($method === 'POST' && $path === '/api/auth/register') {
        AuthController::register();
    }
    if ($method === 'GET' && $path === '/api/auth/me') {
        AuthController::me();
    }
    if ($method === 'POST' && $path === '/api/auth/logout') {
        AuthController::logout();
    }
    if ($method === 'POST' && $path === '/api/auth/revoke-all') {
        AuthController::revokeAll();
    }
    if ($method === 'GET' && $path === '/api/auth/recipient') {
        AuthController::checkOwnerByMobile();
    }

    // --- Public QR & PDF SHA-256 Verification ---
    if ($method === 'POST' && $path === '/api/verify/pdf') {
        LicenceController::verifyUploadedPdf();
    }
    if ($method === 'GET' && preg_match('#^/api/verify/([^/]+)$#', $path, $m)) {
        LicenceController::verifyByToken(rawurldecode($m[1]));
    }

    // --- Pet Registrations, Renewals, Lifecycle & Transfers ---
    if ($method === 'GET' && $path === '/api/pets') {
        PetController::list();
    }
    if ($method === 'POST' && $path === '/api/pets') {
        PetController::createBatch();
    }
    if ($method === 'POST' && preg_match('#^/api/pets/([^/]+)/review$#', $path, $m)) {
        PetController::review(rawurldecode($m[1]));
    }
    if ($method === 'POST' && preg_match('#^/api/pets/([^/]+)/resubmit$#', $path, $m)) {
        PetController::resubmit(rawurldecode($m[1]));
    }
    if ($method === 'POST' && preg_match('#^/api/pets/([^/]+)/renew$#', $path, $m)) {
        PetController::renew(rawurldecode($m[1]));
    }
    if ($method === 'POST' && preg_match('#^/api/pets/([^/]+)/lifecycle$#', $path, $m)) {
        PetController::updateLifecycle(rawurldecode($m[1]));
    }
    if ($method === 'POST' && preg_match('#^/api/pets/([^/]+)/transfer-request$#', $path, $m)) {
        PetController::requestTransfer(rawurldecode($m[1]));
    }
    if ($method === 'POST' && preg_match('#^/api/pets/([^/]+)/transfer-resolve$#', $path, $m)) {
        PetController::resolveTransfer(rawurldecode($m[1]));
    }
    if ($method === 'GET' && preg_match('#^/api/attachments/([^/]+)$#', $path, $m)) {
        PetController::downloadAttachment(rawurldecode($m[1]));
    }

    // --- Official Licences ---
    if ($method === 'POST' && $path === '/api/licences/issue') {
        LicenceController::issueFromApi();
    }
    if ($method === 'GET' && preg_match('#^/api/licences/by-registration/([^/]+)$#', $path, $m)) {
        LicenceController::getByRegistrationRef(rawurldecode($m[1]));
    }
    if ($method === 'POST' && preg_match('#^/api/licences/([^/]+)/amend$#', $path, $m)) {
        LicenceController::amend(rawurldecode($m[1]));
    }
    if ($method === 'POST' && preg_match('#^/api/licences/([^/]+)/renew$#', $path, $m)) {
        LicenceController::renew(rawurldecode($m[1]));
    }
    if ($method === 'POST' && preg_match('#^/api/licences/([^/]+)/status$#', $path, $m)) {
        LicenceController::updateStatus(rawurldecode($m[1]));
    }
    if ($method === 'GET' && preg_match('#^/api/licences/([^/]+)/download$#', $path, $m)) {
        LicenceController::downloadPdf(rawurldecode($m[1]));
    }
    if ($method === 'GET' && preg_match('#^/api/licences/([^/]+)$#', $path, $m)) {
        LicenceController::getById(rawurldecode($m[1]));
    }

    // --- Admin & Streets ---
    if ($method === 'GET' && $path === '/api/admin/overview') {
        AdminController::overview();
    }
    if ($method === 'GET' && $path === '/api/admin/users') {
        AdminController::listUsers();
    }
    if ($method === 'POST' && $path === '/api/admin/officials') {
        AdminController::createOfficial();
    }
    if ($method === 'POST' && preg_match('#^/api/admin/users/([^/]+)/active$#', $path, $m)) {
        AdminController::setUserActive(rawurldecode($m[1]));
    }
    if ($method === 'GET' && $path === '/api/admin/audit/verify') {
        AdminController::verifyAudit();
    }
    if ($method === 'GET' && $path === '/api/streets') {
        AdminController::listStreets();
    }
    if ($method === 'POST' && $path === '/api/streets') {
        AdminController::addStreet();
    }

    Security::jsonError(404, 'API endpoint not found.', 'NOT_FOUND');
} catch (\Throwable $e) {
    error_log('[tcmc-pet-api unhandled] ' . $e->getMessage());
    Security::jsonError(500, 'An internal server error occurred. Please try again later.', 'INTERNAL_ERROR');
}
