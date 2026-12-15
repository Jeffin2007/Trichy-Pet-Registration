<?php
declare(strict_types=1);

namespace Tcmc\PetLicence;

final class AuthService
{
    public const COOKIE_NAME = 'tcmc_session';
    private const JWT_ISS = 'tcmc-pet-licence';
    private const JWT_AUD = 'tcmc-pet-licence-api';
    // Constant dummy bcrypt hash used to equalize login timing when a mobile number does not exist
    private const DUMMY_PIN_HASH = '$2y$10$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234';

    public static function hashPin(string $pin): string
    {
        $algo = defined('PASSWORD_ARGON2ID') ? PASSWORD_ARGON2ID : PASSWORD_BCRYPT;
        return password_hash($pin, $algo);
    }

    public static function verifyPin(string $pin, string $hash): bool
    {
        return password_verify($pin, $hash);
    }

    private static function b64urlEncode(string $raw): string
    {
        return rtrim(strtr(base64_encode($raw), '+/', '-_'), '=');
    }

    private static function b64urlDecode(string $encoded): ?string
    {
        $pad = strlen($encoded) % 4;
        if ($pad > 0) {
            $encoded .= str_repeat('=', 4 - $pad);
        }
        $decoded = base64_decode(strtr($encoded, '-_', '+/'), true);
        return $decoded === false ? null : $decoded;
    }

    /**
     * @param array<string, mixed> $payload
     */
    private static function signJwt(array $payload): string
    {
        $header = self::b64urlEncode(json_encode(['alg' => 'HS256', 'typ' => 'JWT'], JSON_THROW_ON_ERROR));
        $payload['iss'] = self::JWT_ISS;
        $payload['aud'] = self::JWT_AUD;
        $body = self::b64urlEncode(json_encode($payload, JSON_THROW_ON_ERROR));
        $sig = self::b64urlEncode(hash_hmac('sha256', "{$header}.{$body}", Config::jwtSecret(), true));
        return "{$header}.{$body}.{$sig}";
    }

    /**
     * Strictly verifies HS256 JWT with dual-secret rotation (AUTH_JWT_PREVIOUS_SECRET).
     *
     * @return array<string, mixed>|null
     */
    private static function verifyJwt(string $token): ?array
    {
        $parts = explode('.', $token);
        if (count($parts) !== 3) {
            return null;
        }
        [$headerB64, $bodyB64, $sigB64] = $parts;
        $headerRaw = self::b64urlDecode($headerB64);
        $bodyRaw = self::b64urlDecode($bodyB64);
        $givenSig = self::b64urlDecode($sigB64);
        if ($headerRaw === null || $bodyRaw === null || $givenSig === null) {
            return null;
        }

        $header = json_decode($headerRaw, true);
        if (!is_array($header) || ($header['alg'] ?? null) !== 'HS256' || ($header['typ'] ?? null) !== 'JWT') {
            return null;
        }

        $secrets = [Config::jwtSecret()];
        $prev = Config::jwtPreviousSecret();
        if ($prev !== '') {
            $secrets[] = $prev;
        }

        $sigOk = false;
        foreach ($secrets as $secret) {
            $expected = hash_hmac('sha256', "{$headerB64}.{$bodyB64}", $secret, true);
            if (hash_equals($expected, $givenSig)) {
                $sigOk = true;
                break;
            }
        }
        if (!$sigOk) {
            return null;
        }

        $payload = json_decode($bodyRaw, true);
        if (!is_array($payload)) {
            return null;
        }
        if (($payload['iss'] ?? null) !== self::JWT_ISS || ($payload['aud'] ?? null) !== self::JWT_AUD) {
            return null;
        }
        $now = time();
        if (!isset($payload['exp']) || !is_int($payload['exp']) || $payload['exp'] <= $now) {
            return null;
        }
        if (isset($payload['nbf']) && is_int($payload['nbf']) && $payload['nbf'] > $now) {
            return null;
        }
        return $payload;
    }

    /**
     * Authenticates credentials against PostgreSQL, creates a revocable session, and sets HttpOnly cookie.
     *
     * @return array{token: string, expiresAt: string, user: array<string, mixed>}
     */
    public static function login(string $mobileNumber, string $pin, ?string $expectedRole = null): array
    {
        $pdo = Database::pdo();
        $stmt = $pdo->prepare('SELECT * FROM users WHERE mobile_number = ? AND active = TRUE LIMIT 1');
        $stmt->execute([trim($mobileNumber)]);
        $user = $stmt->fetch();

        if (!$user) {
            // Equalize password-verification latency to prevent timing-based account enumeration
            self::verifyPin($pin, self::DUMMY_PIN_HASH);
            Security::jsonError(401, 'Invalid role, mobile number, or 6-digit PIN.', 'UNAUTHENTICATED');
        }
        if (!self::verifyPin($pin, (string)$user['pin_hash'])) {
            Security::jsonError(401, 'Invalid role, mobile number, or 6-digit PIN.', 'UNAUTHENTICATED');
        }
        if ($expectedRole !== null && $expectedRole !== '' && $user['role'] !== $expectedRole) {
            Security::jsonError(401, 'Invalid role, mobile number, or 6-digit PIN.', 'UNAUTHENTICATED');
        }

        return self::createSessionForUser($user);
    }

    /**
     * @param array<string, mixed> $user
     * @return array{token: string, expiresAt: string, user: array<string, mixed>}
     */
    public static function createSessionForUser(array $user): array
    {
        $pdo = Database::pdo();
        $jti = 'sess-' . Security::uuidV4();
        $now = time();
        $ttl = Config::sessionTtlSeconds();
        $exp = $now + $ttl;
        $issuedIso = gmdate('Y-m-d\TH:i:s.000\Z', $now);
        $expiresIso = gmdate('Y-m-d\TH:i:s.000\Z', $exp);

        $ins = $pdo->prepare(
            'INSERT INTO user_sessions (jti, user_id, role, issued_at, expires_at, ip_address, user_agent)
             VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        $ins->execute([
            $jti,
            $user['id'],
            $user['role'],
            $issuedIso,
            $expiresIso,
            Security::clientIp(),
            substr((string)($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 250),
        ]);

        $token = self::signJwt([
            'sub' => (string)$user['id'],
            'sid' => $jti,
            'role' => (string)$user['role'],
            'iat' => $now,
            'exp' => $exp,
        ]);

        setcookie(self::COOKIE_NAME, $token, [
            'expires' => $exp,
            'path' => '/',
            'secure' => Config::isProduction(),
            'httponly' => true,
            'samesite' => 'Strict',
        ]);

        return [
            'token' => $token,
            'expiresAt' => $expiresIso,
            'user' => self::formatPublicUser($user),
        ];
    }

    public static function clearSessionCookie(): void
    {
        setcookie(self::COOKIE_NAME, '', [
            'expires' => time() - 3600,
            'path' => '/',
            'secure' => Config::isProduction(),
            'httponly' => true,
            'samesite' => 'Strict',
        ]);
    }

    public static function revokeSession(string $jti): void
    {
        $stmt = Database::pdo()->prepare(
            'UPDATE user_sessions SET revoked_at = NOW() WHERE jti = ? AND revoked_at IS NULL'
        );
        $stmt->execute([$jti]);
    }

    public static function revokeAllSessionsForUser(string $userId): int
    {
        $stmt = Database::pdo()->prepare(
            'UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = ? AND revoked_at IS NULL'
        );
        $stmt->execute([$userId]);
        return $stmt->rowCount();
    }

    /**
     * Resolves the authenticated actor from Authorization: Bearer <jwt> OR HttpOnly cookie,
     * verifying server-side session non-revocation, expiry, and users.active = TRUE.
     *
     * @return array<string, mixed>|null
     */
    public static function currentActor(): ?array
    {
        $token = '';
        $authHeader = (string)($_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '');
        if (str_starts_with($authHeader, 'Bearer ')) {
            $token = trim(substr($authHeader, 7));
        } elseif (!empty($_COOKIE[self::COOKIE_NAME])) {
            $token = trim((string)$_COOKIE[self::COOKIE_NAME]);
        }
        if ($token === '') {
            return null;
        }

        $payload = self::verifyJwt($token);
        if ($payload === null || empty($payload['sid']) || empty($payload['sub'])) {
            return null;
        }

        $stmt = Database::pdo()->prepare(
            'SELECT u.*, s.jti
             FROM user_sessions s
             INNER JOIN users u ON u.id = s.user_id
             WHERE s.jti = ?
               AND s.user_id = ?
               AND s.revoked_at IS NULL
               AND s.expires_at > NOW()
               AND u.active = TRUE
             LIMIT 1'
        );
        $stmt->execute([(string)$payload['sid'], (string)$payload['sub']]);
        $row = $stmt->fetch();
        return is_array($row) ? $row : null;
    }

    /**
     * @return array<string, mixed>
     */
    public static function requireActor(): array
    {
        $actor = self::currentActor();
        if ($actor === null) {
            Security::jsonError(401, 'Authentication required. Please sign in again.', 'UNAUTHENTICATED');
        }
        return $actor;
    }

    /**
     * Formats a DB user row into the exact UserAccount shape expected by the React frontend
     * (never exposing pin_hash).
     *
     * @param array<string, mixed> $row
     * @return array<string, mixed>
     */
    public static function formatPublicUser(array $row): array
    {
        return [
            'id' => (string)$row['id'],
            'role' => (string)$row['role'],
            'designation' => (string)($row['designation'] ?? ''),
            'canApproveLicences' => (bool)$row['can_approve_licences'],
            'canManageApprovers' => (bool)$row['can_manage_approvers'],
            'title' => (string)$row['title'],
            'ownerName' => (string)$row['owner_name'],
            'mobileNumber' => (string)$row['mobile_number'],
            'email' => (string)$row['email'],
            'active' => (bool)$row['active'],
            'address' => [
                'state' => (string)($row['state'] ?? 'Tamilnadu / தமிழ்நாடு'),
                'zone' => (string)$row['zone'],
                'wardNo' => (string)$row['ward_no'],
                'streetName' => (string)$row['street_name'],
                'doorNo' => (string)$row['door_no'],
                'localityBuildingName' => (string)$row['locality_building_name'],
                'pinCode' => (string)$row['pin_code'],
            ],
            'createdAt' => (string)$row['created_at'],
        ];
    }
}
