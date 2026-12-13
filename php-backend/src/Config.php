<?php
declare(strict_types=1);

namespace Tcmc\PetLicence;

final class Config
{
    private static bool $loaded = false;

    public static function loadEnv(?string $envFile = null): void
    {
        if (self::$loaded) {
            return;
        }
        self::$loaded = true;
        $path = $envFile ?? dirname(__DIR__) . '/.env';
        if (!is_file($path) || !is_readable($path)) {
            return;
        }
        $lines = file($path, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
        if ($lines === false) {
            return;
        }
        foreach ($lines as $line) {
            $trimmed = trim($line);
            if ($trimmed === '' || str_starts_with($trimmed, '#')) {
                continue;
            }
            $pos = strpos($trimmed, '=');
            if ($pos === false) {
                continue;
            }
            $key = trim(substr($trimmed, 0, $pos));
            $val = trim(substr($trimmed, $pos + 1));
            $val = trim($val, "\"'");
            if ($key !== '' && getenv($key) === false) {
                putenv("{$key}={$val}");
                $_ENV[$key] = $val;
            }
        }
    }

    public static function get(string $key, string $default = ''): string
    {
        self::loadEnv();
        $v = $_ENV[$key] ?? getenv($key);
        return ($v === false || $v === null) ? $default : trim((string)$v);
    }

    public static function isProduction(): bool
    {
        return strtolower(self::get('APP_ENV', 'production')) === 'production';
    }

    public static function appBaseUrl(): string
    {
        return rtrim(self::get('APP_BASE_URL', 'https://www.smarttrichy.in'), '/');
    }

    public static function allowedOrigin(): string
    {
        $parsed = parse_url(self::appBaseUrl());
        if (!is_array($parsed) || empty($parsed['scheme']) || empty($parsed['host'])) {
            return 'https://www.smarttrichy.in';
        }
        $port = isset($parsed['port']) ? ':' . $parsed['port'] : '';
        return strtolower($parsed['scheme'] . '://' . $parsed['host'] . $port);
    }

    public static function dbDsn(): string
    {
        $host = self::get('DB_HOST', '127.0.0.1');
        $port = self::get('DB_PORT', '3306');
        $name = self::get('DB_NAME', 'tcmc_pet_registration');
        return "mysql:host={$host};port={$port};dbname={$name};charset=utf8mb4";
    }

    public static function dbUser(): string
    {
        return self::get('DB_USER', 'tcmc_pet_app');
    }

    public static function dbPass(): string
    {
        return self::get('DB_PASS', '');
    }

    public static function jwtSecret(): string
    {
        $secret = self::get('AUTH_JWT_SECRET');
        if (strlen($secret) < 32) {
            throw new \RuntimeException('CONFIG_ERROR: AUTH_JWT_SECRET must be set (>= 32 chars).');
        }
        return $secret;
    }

    public static function jwtPreviousSecret(): string
    {
        return self::get('AUTH_JWT_PREVIOUS_SECRET');
    }

    public static function sessionTtlSeconds(): int
    {
        return max(300, (int)self::get('AUTH_SESSION_TTL_SECONDS', '28800'));
    }

    public static function privateStorageDir(): string
    {
        $dir = self::get('PRIVATE_STORAGE_DIR', dirname(__DIR__) . '/storage/private');
        return rtrim($dir, '/\\');
    }

    public static function auditVaultDir(): string
    {
        $dir = self::get('AUDIT_VAULT_DIR', dirname(__DIR__) . '/storage/audit-vault');
        return rtrim($dir, '/\\');
    }

    public static function licencePrefix(): string
    {
        return strtoupper(self::get('LICENCE_PREFIX', 'TCMC'));
    }

    public static function corporationName(): string
    {
        return self::get('MUNICIPAL_CORPORATION_NAME', 'Tiruchirappalli City Municipal Corporation');
    }

    public static function departmentName(): string
    {
        return self::get('MUNICIPAL_DEPARTMENT_NAME', 'Public Health & Veterinary Wing');
    }

    public static function pdfRendererCmd(): string
    {
        // Optional server-side headless Chromium or wkhtmltopdf binary path
        return self::get('PDF_RENDERER_BIN', '');
    }

    public static function trustProxy(): bool
    {
        $v = strtolower(self::get('TRUST_PROXY', '0'));
        return $v === '1' || $v === 'true';
    }
}
