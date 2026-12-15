import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage } from 'node:http';
import { LICENCE_CONFIG, isProductionMode } from './config.ts';
import { getDb } from './db.ts';
import { ensurePrivateDir, restrictToCurrentUser } from './fsSecurity.ts';

export interface VerifiedActor {
  id: string;
  name: string;
  role: 'Pet Owner' | 'Official' | 'Admin';
  designation: string;
  zone: string;
  wardNo: string;
  sessionId: string;
}

interface AuthUserRow {
  user_id: string;
  mobile_number: string;
  full_name: string;
  role: 'Pet Owner' | 'Official' | 'Admin';
  designation: string;
  zone: string;
  ward_no: string;
  pin_salt: string;
  pin_hash: string;
  active: number;
}

interface AuthSessionRow {
  session_id: string;
  user_id: string;
  issued_at: string;
  expires_at: string;
  revoked_at: string | null;
}

const SESSION_COOKIE_NAME = 'tcmc_session';
const PBKDF2_ITERATIONS = 100_000;
const PBKDF2_KEYLEN = 32;

function getJwtSecret(): Buffer {
  const configured = LICENCE_CONFIG.authJwtSecret;
  if (configured) return Buffer.from(configured, 'utf8');
  if (isProductionMode()) {
    throw new Error('AUTH_CONFIG_MISSING: AUTH_JWT_SECRET (>=32 chars) is required in production.');
  }
  ensurePrivateDir(LICENCE_CONFIG.keystoreDir);
  const file = path.join(LICENCE_CONFIG.keystoreDir, '.dev-jwt-secret');
  if (!fs.existsSync(file)) {
    try {
      fs.writeFileSync(file, crypto.randomBytes(32).toString('base64url'), { flag: 'wx', mode: 0o600 });
      restrictToCurrentUser(file);
    } catch {
      // created concurrently
    }
  }
  return Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'utf8');
}

function hashPin(pin: string, salt: string): string {
  return crypto.pbkdf2Sync(pin, salt, PBKDF2_ITERATIONS, PBKDF2_KEYLEN, 'sha512').toString('hex');
}

function verifyPin(pin: string, salt: string, expectedHex: string): boolean {
  const actual = Buffer.from(hashPin(pin, salt), 'hex');
  const expected = Buffer.from(expectedHex, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function b64url(input: Buffer | string): string {
  return (Buffer.isBuffer(input) ? input : Buffer.from(input, 'utf8')).toString('base64url');
}

const JWT_ISSUER = 'tcmc-pet-licence';
const JWT_AUDIENCE = 'tcmc-pet-licence-api';

function signHs256Jwt(payload: Record<string, unknown>): string {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(
    JSON.stringify({
      ...payload,
      iss: JWT_ISSUER,
      aud: JWT_AUDIENCE,
    }),
  );
  const sig = crypto.createHmac('sha256', getJwtSecret()).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

function verifyHs256Jwt(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, bodyB64, sigB64] = parts;
  try {
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
      alg?: string;
      typ?: string;
    };
    // Strictly pin HS256; reject alg:none, RS256, or unexpected types before signature verification
    if (header.alg !== 'HS256' || header.typ !== 'JWT') return null;

    const givenSig = Buffer.from(sigB64, 'base64url');
    const candidateSecrets: Buffer[] = [getJwtSecret()];
    if (LICENCE_CONFIG.authJwtPreviousSecret) {
      candidateSecrets.push(Buffer.from(LICENCE_CONFIG.authJwtPreviousSecret, 'utf8'));
    }
    const sigValid = candidateSecrets.some((secret) => {
      const expectedSig = crypto.createHmac('sha256', secret).update(`${headerB64}.${bodyB64}`).digest();
      return expectedSig.length === givenSig.length && crypto.timingSafeEqual(expectedSig, givenSig);
    });
    if (!sigValid) return null;

    const payload = JSON.parse(Buffer.from(bodyB64, 'base64url').toString('utf8')) as Record<string, unknown>;
    if (payload.iss !== JWT_ISSUER || payload.aud !== JWT_AUDIENCE) return null;
    if (typeof payload.exp !== 'number' || payload.exp * 1000 <= Date.now()) {
      return null;
    }
    if (typeof payload.nbf === 'number' && payload.nbf * 1000 > Date.now()) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

/**
 * Seeds default development accounts ONLY in non-production mode.
 * In production, accounts must be provisioned via institutional identity / admin provisioning.
 */
export function ensureDefaultAuthUsers(): void {
  if (isProductionMode()) return;
  const db = getDb();
  const seeds: Array<{
    id: string;
    mobile: string;
    name: string;
    role: 'Pet Owner' | 'Official' | 'Admin';
    designation: string;
    zone: string;
    wardNo: string;
    pin: string;
  }> = [
    {
      id: 'usr-owner-1',
      mobile: '9876543210',
      name: 'Karthik Subramanian',
      role: 'Pet Owner',
      designation: 'Citizen',
      zone: '4',
      wardNo: '56',
      pin: '123456',
    },
    {
      id: 'usr-owner-2',
      mobile: '9876543211',
      name: 'Priya Natarajan',
      role: 'Pet Owner',
      designation: 'Citizen',
      zone: '1',
      wardNo: '5',
      pin: '123456',
    },
    {
      id: 'usr-official-1',
      mobile: '9000011111',
      name: 'Dr. Meenakshi Sundaram (VO)',
      role: 'Official',
      designation: 'Veterinary Officer, Zone 4',
      zone: '4',
      wardNo: '51',
      pin: '111111',
    },
    {
      id: 'usr-admin-1',
      mobile: '9999900000',
      name: 'Trichy Health Administrator',
      role: 'Admin',
      designation: 'Municipal Health Administrator',
      zone: '4',
      wardNo: '51',
      pin: '000000',
    },
  ];
  for (const s of seeds) {
    const exists = db.prepare('SELECT 1 FROM auth_users WHERE user_id = ?').get(s.id);
    if (!exists) {
      const salt = crypto.randomBytes(16).toString('hex');
      db.prepare(
        `INSERT INTO auth_users (user_id, mobile_number, full_name, role, designation, zone, ward_no, pin_salt, pin_hash, active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      ).run(s.id, s.mobile, s.name, s.role, s.designation, s.zone, s.wardNo, salt, hashPin(s.pin, salt), new Date().toISOString());
    }
  }
}

export function registerBackendUser(params: {
  userId: string;
  mobileNumber: string;
  fullName: string;
  role: 'Pet Owner' | 'Official' | 'Admin';
  designation?: string;
  zone?: string;
  wardNo?: string;
  pin: string;
}): void {
  const db = getDb();
  const salt = crypto.randomBytes(16).toString('hex');
  db.prepare(
    `INSERT INTO auth_users (user_id, mobile_number, full_name, role, designation, zone, ward_no, pin_salt, pin_hash, active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
     ON CONFLICT(user_id) DO UPDATE SET full_name = excluded.full_name, designation = excluded.designation, zone = excluded.zone, ward_no = excluded.ward_no`,
  ).run(
    params.userId,
    params.mobileNumber,
    params.fullName,
    params.role,
    params.designation || (params.role === 'Pet Owner' ? 'Citizen' : params.role),
    params.zone || '4',
    params.wardNo || '51',
    salt,
    hashPin(params.pin, salt),
    new Date().toISOString(),
  );
}

export interface LoginResult {
  token: string;
  expiresAt: string;
  actor: VerifiedActor;
  cookieHeader: string;
}

/**
 * Authenticates a user against server-side PBKDF2-SHA512 credentials, derives their authoritative
 * role from the database (never trusting client claims), and issues a revocable HS256 JWT.
 */
export function authenticateAndCreateSession(params: {
  mobileNumber: string;
  pin: string;
  expectedRole?: string;
  ttlSeconds?: number;
}): LoginResult {
  const db = getDb();
  const user = db
    .prepare('SELECT * FROM auth_users WHERE mobile_number = ? AND active = 1')
    .get(params.mobileNumber.trim()) as unknown as AuthUserRow | undefined;

  if (!user) {
    // Equalize PBKDF2 latency so invalid mobile numbers cannot be enumerated by response timing
    hashPin(params.pin, '00000000000000000000000000000000');
    throw new Error('UNAUTHENTICATED: Invalid credentials.');
  }
  if (!verifyPin(params.pin, user.pin_salt, user.pin_hash)) {
    throw new Error('UNAUTHENTICATED: Invalid credentials.');
  }
  if (params.expectedRole && user.role !== params.expectedRole) {
    throw new Error('UNAUTHENTICATED: Invalid credentials.');
  }

  const sessionId = `sess-${crypto.randomUUID()}`;
  const nowSec = Math.floor(Date.now() / 1000);
  const ttl = Math.max(60, params.ttlSeconds ?? LICENCE_CONFIG.authSessionTtlSeconds);
  const expSec = nowSec + ttl;
  const issuedAt = new Date(nowSec * 1000).toISOString();
  const expiresAt = new Date(expSec * 1000).toISOString();

  db.prepare(
    'INSERT INTO auth_sessions (session_id, user_id, issued_at, expires_at) VALUES (?, ?, ?, ?)',
  ).run(sessionId, user.user_id, issuedAt, expiresAt);

  const token = signHs256Jwt({
    sub: user.user_id,
    sid: sessionId,
    role: user.role,
    iat: nowSec,
    exp: expSec,
  });

  const secureAttr = isProductionMode() ? '; Secure' : '';
  const cookieHeader = `${SESSION_COOKIE_NAME}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${ttl}${secureAttr}`;

  return {
    token,
    expiresAt,
    actor: {
      id: user.user_id,
      name: user.full_name,
      role: user.role,
      designation: user.designation,
      zone: user.zone,
      wardNo: user.ward_no,
      sessionId,
    },
    cookieHeader,
  };
}

export function revokeSession(sessionId: string, reason = 'User logout'): void {
  getDb()
    .prepare('UPDATE auth_sessions SET revoked_at = ?, revoke_reason = ? WHERE session_id = ? AND revoked_at IS NULL')
    .run(new Date().toISOString(), reason, sessionId);
}

export function revokeAllUserSessions(userId: string, reason = 'Administrative revocation'): number {
  const res = getDb()
    .prepare('UPDATE auth_sessions SET revoked_at = ?, revoke_reason = ? WHERE user_id = ? AND revoked_at IS NULL')
    .run(new Date().toISOString(), reason, userId);
  return Number(res.changes);
}

export function buildLogoutCookieHeader(): string {
  const secureAttr = isProductionMode() ? '; Secure' : '';
  return `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secureAttr}`;
}

function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  return out;
}

/**
 * Extracts and verifies the JWT from Authorization: Bearer <jwt> or HttpOnly cookie, checks
 * server-side session expiry and non-revocation, and derives actor identity & role from DB.
 */
export function verifyTokenToActor(token: string): VerifiedActor | null {
  const payload = verifyHs256Jwt(token);
  if (!payload || typeof payload.sid !== 'string' || typeof payload.sub !== 'string') return null;

  const db = getDb();
  const session = db
    .prepare('SELECT * FROM auth_sessions WHERE session_id = ? AND user_id = ?')
    .get(payload.sid, payload.sub) as unknown as AuthSessionRow | undefined;

  if (!session || session.revoked_at !== null) return null;
  if (Date.parse(session.expires_at) <= Date.now()) return null;

  const user = db
    .prepare('SELECT * FROM auth_users WHERE user_id = ? AND active = 1')
    .get(session.user_id) as unknown as AuthUserRow | undefined;
  if (!user) return null;

  return {
    id: user.user_id,
    name: user.full_name,
    role: user.role,
    designation: user.designation,
    zone: user.zone,
    wardNo: user.ward_no,
    sessionId: session.session_id,
  };
}

export function authenticateRequest(req: IncomingMessage): VerifiedActor | null {
  const authHeader = String(req.headers.authorization ?? '');
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return verifyTokenToActor(token);
  }
  const cookies = parseCookieHeader(req.headers.cookie);
  if (cookies[SESSION_COOKIE_NAME]) {
    return verifyTokenToActor(cookies[SESSION_COOKIE_NAME]);
  }
  return null;
}

export function requireAuthenticatedActor(req: IncomingMessage): VerifiedActor {
  const actor = authenticateRequest(req);
  if (!actor) {
    throw new Error('UNAUTHENTICATED: Valid authentication session or Bearer JWT is required.');
  }
  return actor;
}
