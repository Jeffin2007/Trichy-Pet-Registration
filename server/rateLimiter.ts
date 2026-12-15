import type { IncomingMessage } from 'node:http';
import { LICENCE_CONFIG } from './config.ts';

export interface RateLimitRule {
  bucket: string;
  windowMs: number;
  maxRequests: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
}

const MAX_TRACKED_KEYS = 10_000;
const buckets = new Map<string, number[]>();

export function clearRateLimits(): void {
  buckets.clear();
}

function pruneExpiredBuckets(now: number, maxWindowMs: number): void {
  if (buckets.size < MAX_TRACKED_KEYS) return;
  for (const [k, ts] of buckets) {
    if (ts.length === 0 || ts[ts.length - 1] <= now - maxWindowMs) {
      buckets.delete(k);
    }
  }
  // If still above cap under flood, evict oldest inserted entries
  while (buckets.size >= MAX_TRACKED_KEYS) {
    const oldestKey = buckets.keys().next().value;
    if (!oldestKey) break;
    buckets.delete(oldestKey);
  }
}

export function extractClientIp(req: IncomingMessage): string {
  if (LICENCE_CONFIG.trustProxy) {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) {
      // Read rightmost entry appended by trusted reverse proxy (blocks client-spoofed leftmost XFF)
      const parts = xff.split(',').map((s) => s.trim()).filter(Boolean);
      if (parts.length > 0) return parts[parts.length - 1];
    }
  }
  return req.socket.remoteAddress || 'unknown';
}

export function checkRateLimitByKey(keyId: string, rule: RateLimitRule): RateLimitDecision {
  const now = Date.now();
  pruneExpiredBuckets(now, rule.windowMs);
  const key = `${rule.bucket}:${keyId}`;
  const cutoff = now - rule.windowMs;
  const timestamps = (buckets.get(key) ?? []).filter((t) => t > cutoff);

  if (timestamps.length >= rule.maxRequests) {
    const oldest = timestamps[0];
    const retryAfterMs = Math.max(1000, oldest + rule.windowMs - now);
    buckets.set(key, timestamps);
    return {
      allowed: false,
      limit: rule.maxRequests,
      remaining: 0,
      retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
    };
  }

  timestamps.push(now);
  buckets.set(key, timestamps);
  return {
    allowed: true,
    limit: rule.maxRequests,
    remaining: Math.max(0, rule.maxRequests - timestamps.length),
    retryAfterSeconds: 0,
  };
}

export function checkRateLimit(req: IncomingMessage, rule: RateLimitRule): RateLimitDecision {
  return checkRateLimitByKey(extractClientIp(req), rule);
}

export const RATE_LIMIT_RULES = {
  get authLogin(): RateLimitRule {
    return {
      bucket: 'auth-login-ip',
      windowMs: 60_000,
      maxRequests: Number(process.env.RATE_LIMIT_AUTH_PER_MIN || 15),
    };
  },
  get authLoginAccount(): RateLimitRule {
    return {
      bucket: 'auth-login-account',
      windowMs: 15 * 60_000,
      maxRequests: Number(
        process.env.RATE_LIMIT_AUTH_ACCOUNT_PER_15MIN ||
          process.env.RATE_LIMIT_AUTH_ACCOUNT_PER_5MIN ||
          5,
      ),
    };
  },
  get publicVerify(): RateLimitRule {
    return {
      bucket: 'public-verify',
      windowMs: 60_000,
      maxRequests: Number(process.env.RATE_LIMIT_VERIFY_PER_MIN || 60),
    };
  },
  get signingApi(): RateLimitRule {
    return {
      bucket: 'signing-api',
      windowMs: 60_000,
      maxRequests: Number(process.env.RATE_LIMIT_SIGNING_PER_MIN || 30),
    };
  },
};
