<?php
declare(strict_types=1);

namespace Tcmc\PetLicence;

/**
 * MySQL-backed sliding-window rate limiter safe across multi-worker PHP-FPM / Apache deployments.
 */
final class RateLimiter
{
    public static function enforce(string $bucket, string $keyId, int $maxRequests, int $windowSeconds): void
    {
        $pdo = Database::pdo();
        $nowMs = (int)floor(microtime(true) * 1000);
        $cutoffMs = $nowMs - ($windowSeconds * 1000);
        $bucketKey = substr("{$bucket}:{$keyId}", 0, 160);

        // Prune expired hits for this bucket (and opportunistically prune old global rows)
        $del = $pdo->prepare('DELETE FROM rate_limits WHERE bucket_key = ? AND hit_at_ms <= ?');
        $del->execute([$bucketKey, $cutoffMs]);

        $stmt = $pdo->prepare('SELECT COUNT(*) AS cnt, MIN(hit_at_ms) AS oldest FROM rate_limits WHERE bucket_key = ? AND hit_at_ms > ?');
        $stmt->execute([$bucketKey, $cutoffMs]);
        $row = $stmt->fetch();
        $count = (int)($row['cnt'] ?? 0);

        header("X-RateLimit-Limit: {$maxRequests}");
        header('X-RateLimit-Remaining: ' . max(0, $maxRequests - $count - 1));

        if ($count >= $maxRequests) {
            $oldest = (int)($row['oldest'] ?? $nowMs);
            $retryAfter = max(1, (int)ceil((($oldest + ($windowSeconds * 1000)) - $nowMs) / 1000));
            header("Retry-After: {$retryAfter}");
            Security::json(429, [
                'error' => 'Too many requests. Please wait before trying again.',
                'retryAfterSeconds' => $retryAfter,
            ]);
        }

        $ins = $pdo->prepare('INSERT INTO rate_limits (bucket_key, hit_at_ms) VALUES (?, ?)');
        $ins->execute([$bucketKey, $nowMs]);
    }
}
