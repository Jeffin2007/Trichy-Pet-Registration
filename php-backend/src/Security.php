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
        header('X-Permitted-Cross-Domain-Policies: none');
        header('Permissions-Policy: camera=(), microphone=(), geolocation=()');
        header("Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob:; font-src 'self' data: https://fonts.gstatic.com; frame-src 'self' blob:; connect-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self';");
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
     *  - Rejects Sec-Fetch-Site when present and not 'same-origin' / 'none' (blocks cross-site & same-site subdomains)
     *  - Validates Origin header (or Referer origin when Origin is absent) against Config::allowedOrigin()
     *  - For cookie-authenticated mutations without Authorization: Bearer, requires at least one verified same-origin signal
     */
    public static function assertSameOriginForMutation(): void
    {
        $allowed = Config::allowedOrigin();
        $fetchSite = strtolower(trim((string)($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '')));
        if ($fetchSite !== '' && $fetchSite !== 'same-origin' && $fetchSite !== 'none') {
            self::jsonError(403, 'Cross-origin request rejected.', 'CSRF_REJECTED');
        }

        $origin = strtolower(trim((string)($_SERVER['HTTP_ORIGIN'] ?? '')));
        $verifiedSameOrigin = ($fetchSite === 'same-origin');

        if ($origin !== '') {
            if ($origin !== $allowed) {
                self::jsonError(403, 'Untrusted origin rejected.', 'CSRF_REJECTED');
            }
            $verifiedSameOrigin = true;
        } else {
            $referer = trim((string)($_SERVER['HTTP_REFERER'] ?? ''));
            if ($referer !== '') {
                $parsed = parse_url($referer);
                if (!is_array($parsed) || empty($parsed['scheme']) || empty($parsed['host'])) {
                    self::jsonError(403, 'Untrusted referer rejected.', 'CSRF_REJECTED');
                }
                $port = isset($parsed['port']) ? ':' . $parsed['port'] : '';
                $refOrigin = strtolower($parsed['scheme'] . '://' . $parsed['host'] . $port);
                if ($refOrigin !== $allowed) {
                    self::jsonError(403, 'Untrusted referer origin rejected.', 'CSRF_REJECTED');
                }
                $verifiedSameOrigin = true;
            }
        }

        $authHeader = (string)($_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '');
        $hasBearer = str_starts_with($authHeader, 'Bearer ');
        $hasCookie = !empty($_COOKIE[AuthService::COOKIE_NAME]);
        if ($hasCookie && !$hasBearer && !$verifiedSameOrigin) {
            self::jsonError(403, 'Missing same-origin verification header on authenticated mutation.', 'CSRF_REJECTED');
        }
    }

    /**
     * Parses JSON request body strictly requiring Content-Type: application/json,
     * capping the stream read at MAX_JSON_BYTES + 1 before parsing to prevent OOM DoS.
     *
     * @return array<string, mixed>
     */
    public static function readJsonBody(): array
    {
        $raw = file_get_contents('php://input', false, null, 0, self::MAX_JSON_BYTES + 1);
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
        $remote = (string)($_SERVER['REMOTE_ADDR'] ?? '0.0.0.0');
        if (Config::trustProxy() && !empty($_SERVER['HTTP_X_FORWARDED_FOR'])) {
            // Use the rightmost entry added by the trusted reverse proxy (prevents client-spoofed leftmost XFF)
            $parts = array_filter(array_map('trim', explode(',', (string)$_SERVER['HTTP_X_FORWARDED_FOR'])));
            if ($parts !== []) {
                $candidate = (string)end($parts);
                if (filter_var($candidate, FILTER_VALIDATE_IP) !== false) {
                    return $candidate;
                }
            }
        }
        return $remote;
    }

    public static function sanitizeDownloadFilename(string $name, string $fallback = 'document.bin'): string
    {
        $base = basename(str_replace(["\0", "\r", "\n", '\\', '/'], '_', $name));
        $clean = preg_replace('/[^A-Za-z0-9._-]/', '_', $base) ?? '';
        $clean = trim($clean, '._');
        return $clean !== '' ? substr($clean, 0, 120) : $fallback;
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
