<?php
declare(strict_types=1);

namespace Tcmc\PetLicence;

/**
 * PostgreSQL-backed sliding-window rate limiter safe across multi-worker PHP-FPM / Apache deployments.
 */
final class RateLimiter
{
    public static function enforce(string $bucket, string $keyId, int $maxRequests, int $windowSeconds): void
    {
        $pdo = Database::pdo();
        $now = time();
        $windowStart = (int)(floor($now / $windowSeconds) * $windowSeconds);
        $bucketKey = substr("{$bucket}:{$keyId}", 0, 128);

        // Opportunistically prune ONLY expired windows belonging to this bucket (never wipe longer-window buckets)
        $del = $pdo->prepare('DELETE FROM rate_limits WHERE bucket_key LIKE ? AND window_start < ?');
        $del->execute(["{$bucket}:%", $windowStart - ($windowSeconds * 2)]);

        $upsert = $pdo->prepare(
            'INSERT INTO rate_limits (bucket_key, window_start, hits)
             VALUES (?, ?, 1)
             ON CONFLICT (bucket_key, window_start)
             DO UPDATE SET hits = rate_limits.hits + 1
             RETURNING hits'
        );
        $upsert->execute([$bucketKey, $windowStart]);
        $row = $upsert->fetch();
        $hits = (int)($row['hits'] ?? 1);

        header("X-RateLimit-Limit: {$maxRequests}");
        header('X-RateLimit-Remaining: ' . max(0, $maxRequests - $hits));

        if ($hits > $maxRequests) {
            $retryAfter = max(1, ($windowStart + $windowSeconds) - $now);
            header("Retry-After: {$retryAfter}");
            Security::json(429, [
                'error' => 'Too many requests. Please wait before trying again.',
                'retryAfterSeconds' => $retryAfter,
            ]);
        }
    }
}
