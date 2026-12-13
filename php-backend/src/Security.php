<?php
declare(strict_types=1);

namespace Tcmc\PetLicence;

final class Security
{
    public const MAX_JSON_BYTES = 15 * 1024 * 1024; // 15 MB for pet registration with base64 attachments

    public static function sendSecurityHeaders(): void
    {
        header('X-Content-Type-Options: nosniff');
        header('X-Frame-Options: SAMEORIGIN');
        header('Referrer-Policy: no-referrer');
        header('Permissions-Policy: camera=(), microphone=(), geolocation=()');
        header('Cache-Control: no-store, no-cache, must-revalidate, private');
        if (Config::isProduction() || (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')) {
            header('Strict-Transport-Security: max-age=31536000; includeSubDomains; preload');
        }

        // Strict same-origin CORS for smarttrichy.in (never wildcard with credentials)
        $origin = strtolower(trim((string)($_SERVER['HTTP_ORIGIN'] ?? '')));
        $allowed = Config::allowedOrigin();
        if ($origin !== '' && $origin === $allowed) {
            header("Access-Control-Allow-Origin: {$allowed}");
            header('Access-Control-Allow-Credentials: true');
            header('Access-Control-Allow-Headers: Content-Type, Authorization');
            header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
            header('Vary: Origin');
        }
    }

    /**
     * CSRF protection for all state-changing routes:
     *  - Rejects Sec-Fetch-Site: cross-site
     *  - Rejects Origin headers not matching smarttrichy.in (Config::allowedOrigin)
     */
    public static function assertSameOriginForMutation(): void
    {
        $fetchSite = strtolower(trim((string)($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '')));
        if ($fetchSite === 'cross-site') {
            self::jsonError(403, 'Cross-site request rejected.', 'CSRF_REJECTED');
        }
        $origin = strtolower(trim((string)($_SERVER['HTTP_ORIGIN'] ?? '')));
        if ($origin !== '' && $origin !== Config::allowedOrigin()) {
            self::jsonError(403, 'Untrusted origin rejected.', 'CSRF_REJECTED');
        }
    }

    /**
     * Parses JSON request body strictly requiring Content-Type: application/json.
     *
     * @return array<string, mixed>
     */
    public static function readJsonBody(): array
    {
        $raw = file_get_contents('php://input');
        if ($raw === false || $raw === '') {
            return [];
        }
        if (strlen($raw) > self::MAX_JSON_BYTES) {
            self::jsonError(413, 'Request payload exceeds maximum allowed size.', 'PAYLOAD_TOO_LARGE');
        }
        $ct = strtolower((string)($_SERVER['CONTENT_TYPE'] ?? ''));
        if (!str_contains($ct, 'application/json')) {
            self::jsonError(400, 'Content-Type must be application/json.', 'BAD_REQUEST');
        }
        $decoded = json_decode($raw, true);
        if (!is_array($decoded)) {
            self::jsonError(400, 'Malformed JSON request body.', 'BAD_REQUEST');
        }
        return $decoded;
    }

    public static function clientIp(): string
    {
        if (Config::trustProxy() && !empty($_SERVER['HTTP_X_FORWARDED_FOR'])) {
            $parts = explode(',', (string)$_SERVER['HTTP_X_FORWARDED_FOR']);
            $ip = trim($parts[0]);
            if (filter_var($ip, FILTER_VALIDATE_IP) !== false) {
                return $ip;
            }
        }
        return (string)($_SERVER['REMOTE_ADDR'] ?? '0.0.0.0');
    }

    public static function uuidV4(): string
    {
        $data = random_bytes(16);
        $data[6] = chr((ord($data[6]) & 0x0f) | 0x40);
        $data[8] = chr((ord($data[8]) & 0x3f) | 0x80);
        return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($data), 4));
    }

    public static function utcNowIso(): string
    {
        $dt = new \DateTimeImmutable('now', new \DateTimeZone('UTC'));
        return $dt->format('Y-m-d\TH:i:s.v\Z');
    }

    public static function json(int $status, array $data): never
    {
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        exit;
    }

    public static function jsonError(int $status, string $message, string $code = 'ERROR'): never
    {
        $errorId = bin2hex(random_bytes(4));
        error_log("[tcmc-pet-api {$errorId}] {$code} (HTTP {$status})");
        self::json($status, [
            'error' => $message,
            'code' => $code,
            'errorId' => $errorId,
        ]);
    }
}
