import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { LICENCE_CONFIG } from './config.ts';
import { ensureLicenceBackendReady } from './bootstrap.ts';
import {
  authenticateAndCreateSession,
  authenticateRequest,
  buildLogoutCookieHeader,
  requireAuthenticatedActor,
  revokeAllUserSessions,
  revokeSession,
} from './authService.ts';
import {
  changeLicenceStatus,
  downloadStoredLicencePdf,
  getLicenceById,
  getLicenceByRegistrationRef,
  getSecurityStatus,
  issueNextLicenceVersion,
  issuePetLicence,
  verifyLicenceByToken,
  verifyUploadedLicencePdf,
  type IssueLicenceInput,
  type StoredLicenceStatus,
} from './licenceService.ts';
import {
  createAuditCheckpoint,
  recordAuditVerification,
  restoreAuditFromBackup,
  verifyAuditIntegrity,
} from './auditService.ts';
import {
  canManageApprovers,
  canOperateLicences,
  grantApproverAuthorisation,
  revokeApproverAuthorisation,
} from './approvalAuthService.ts';
import {
  checkRateLimit,
  checkRateLimitByKey,
  RATE_LIMIT_RULES,
  type RateLimitRule,
} from './rateLimiter.ts';

const MAX_BODY_BYTES = 20 * 1024 * 1024;

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(body));
}

function enforceRateLimit(req: IncomingMessage, res: ServerResponse, rule: RateLimitRule): boolean {
  const decision = checkRateLimit(req, rule);
  res.setHeader('X-RateLimit-Limit', String(decision.limit));
  res.setHeader('X-RateLimit-Remaining', String(decision.remaining));
  if (!decision.allowed) {
    res.setHeader('Retry-After', String(decision.retryAfterSeconds));
    sendJson(res, 429, {
      error: 'Too many requests. Please wait before trying again.',
      retryAfterSeconds: decision.retryAfterSeconds,
    });
    return false;
  }
  return true;
}

async function readRequestBuffer(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += b.length;
    if (total > MAX_BODY_BYTES) throw new Error('PAYLOAD_TOO_LARGE: Request body exceeds the 20 MB limit.');
    chunks.push(b);
  }
  return Buffer.concat(chunks);
}

async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  const ct = String(req.headers['content-type'] ?? '').toLowerCase();
  const buf = await readRequestBuffer(req);
  if (!buf.length) return {} as T;
  if (!ct.includes('application/json')) {
    throw new Error('BAD_REQUEST: Content-Type must be application/json.');
  }
  try {
    return JSON.parse(buf.toString('utf8')) as T;
  } catch {
    throw new Error('BAD_REQUEST: Malformed JSON body.');
  }
}

const SAFE_HOST_RE = /^[A-Za-z0-9.-]+(:\d{1,5})?$/;

function getRequestOrigin(req: IncomingMessage): string {
  if (process.env.PUBLIC_PORTAL_URL) return LICENCE_CONFIG.publicBaseUrl;
  const host = String(req.headers.host ?? '').trim();
  if (!host || !SAFE_HOST_RE.test(host)) return LICENCE_CONFIG.publicBaseUrl;
  const rawProto = LICENCE_CONFIG.trustProxy
    ? String(req.headers['x-forwarded-proto'] ?? 'http').split(',')[0].trim().toLowerCase()
    : 'http';
  const proto = rawProto === 'https' ? 'https' : 'http';
  return `${proto}://${host}`;
}

/**
 * CSRF protection for browser cookie-authenticated mutations:
 *  - Rejects Sec-Fetch-Site: cross-site
 *  - Rejects Origin headers that do not exactly match the expected origin
 */
function assertSameOriginForMutation(req: IncomingMessage): void {
  const expected = getRequestOrigin(req).replace(/\/+$/, '').toLowerCase();
  const allowed = new Set([expected, LICENCE_CONFIG.publicBaseUrl.replace(/\/+$/, '').toLowerCase()]);

  const fetchSite = String(req.headers['sec-fetch-site'] ?? '').toLowerCase();
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    throw new Error('CSRF_REJECTED: Cross-origin mutation request rejected.');
  }

  let verifiedSameOrigin = fetchSite === 'same-origin';
  const origin = String(req.headers.origin ?? '').trim();
  if (origin) {
    if (!allowed.has(origin.replace(/\/+$/, '').toLowerCase())) {
      throw new Error('CSRF_REJECTED: Untrusted Origin header on mutation request.');
    }
    verifiedSameOrigin = true;
  } else {
    const referer = String(req.headers.referer ?? '').trim();
    if (referer) {
      let refOrigin = '';
      try {
        refOrigin = new URL(referer).origin.replace(/\/+$/, '').toLowerCase();
      } catch {
        throw new Error('CSRF_REJECTED: Malformed Referer header on mutation request.');
      }
      if (!allowed.has(refOrigin)) {
        throw new Error('CSRF_REJECTED: Untrusted Referer origin on mutation request.');
      }
      verifiedSameOrigin = true;
    }
  }

  const hasBearer = String(req.headers.authorization ?? '').startsWith('Bearer ');
  const hasCookie = String(req.headers.cookie ?? '').includes('tcmc_session=');
  if (hasCookie && !hasBearer && !verifiedSameOrigin) {
    throw new Error('CSRF_REJECTED: Missing same-origin verification header on cookie-authenticated mutation.');
  }
}

/**
 * Object-level authorization (prevents IDOR & cross-zone Official access):
 *  - Admins may read/download city-wide licences
 *  - Authorised Zone Veterinary Officials may ONLY read/download licences in their assigned Zone
 *  - Pet Owners may ONLY read/download licences where owner.ownerId === actor.id
 */
function assertCanAccessLicence(
  actor: { id: string; name: string; role: string; zone: string },
  licence: { owner: { ownerId: string; zone?: string } },
): void {
  if (actor.role === 'Admin') return;
  if (actor.role === 'Official' && canOperateLicences(actor)) {
    if (!licence.owner.zone || licence.owner.zone === actor.zone) return;
    throw new Error('ACCESS_DENIED: Veterinary Officials can only access licences within their assigned Zone.');
  }
  if (licence.owner.ownerId === actor.id) return;
  throw new Error('ACCESS_DENIED: You are not authorised to access another citizen’s licence.');
}

function serviceTokenOk(req: IncomingMessage): boolean {
  const expected = LICENCE_CONFIG.apiBearerToken;
  if (!expected) return true;
  const given = String(req.headers['x-service-token'] ?? '');
  if (!given) return false;
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

const FRIENDLY: Record<string, { status: number; message: string }> = {
  APPROVAL_AUTH_DENIED: { status: 403, message: 'You are not authorised to approve or manage licences.' },
  ACCESS_DENIED: { status: 403, message: 'You are not authorised to access this licence.' },
  CSRF_REJECTED: { status: 403, message: 'Cross-origin request rejected.' },
  ISSUANCE_REJECTED: { status: 403, message: 'Only an approved registration can receive a licence.' },
  LICENCE_NOT_FOUND: { status: 404, message: 'Licence not found.' },
  VERSION_NOT_FOUND: { status: 404, message: 'That licence version does not exist.' },
  STORAGE_NOT_FOUND: { status: 500, message: 'The licence document is unavailable. The administrator has been notified.' },
  STORAGE_INTEGRITY_FAILURE: { status: 500, message: 'The stored licence document failed its SHA-256 integrity check and was not released.' },
  ISSUANCE_IN_PROGRESS: { status: 409, message: 'This licence is already being issued. Please wait and refresh.' },
  ISSUANCE_CONFLICT: { status: 409, message: 'This licence version was already issued. Please refresh.' },
  VERSION_CONFLICT: { status: 409, message: 'The licence changed while this request was processed. Please refresh and retry.' },
  REVOCATION_PERMANENT: { status: 409, message: 'A revoked licence cannot be changed.' },
  LIFECYCLE_BLOCKED: { status: 409, message: 'A revoked licence cannot be amended or renewed.' },
  BAD_REQUEST: { status: 400, message: 'The request was not understood.' },
  PAYLOAD_TOO_LARGE: { status: 413, message: 'The uploaded file is too large.' },
  UNAUTHENTICATED: { status: 401, message: 'Authentication required.' },
};

function describeError(err: unknown): { status: number; message: string; errorId: string } {
  const errorId = crypto.randomBytes(4).toString('hex');
  const raw = err instanceof Error ? err.message : String(err);
  const code = /^([A-Z][A-Z0-9_]{2,}):/.exec(raw)?.[1] ?? 'INTERNAL_ERROR';
  const known = FRIENDLY[code];
  console.error(`[api-error ${errorId}] ${code}`);
  if (known) return { ...known, errorId };
  return { status: 500, message: 'The request could not be completed. Please try again or contact the administrator.', errorId };
}

/** Handles /api/auth/*, /api/licences/*, and /api/verify/*. Returns true when handled. */
export async function handleLicenceApiRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const parsed = new URL(req.url || '/', 'http://localhost');
  const pathname = parsed.pathname;
  const method = (req.method || 'GET').toUpperCase();
  if (
    !pathname.startsWith('/api/auth') &&
    !pathname.startsWith('/api/licences') &&
    !pathname.startsWith('/api/verify')
  ) {
    return false;
  }

  try {
    await ensureLicenceBackendReady();

    /* -------------------- 1. Authentication endpoints -------------------- */
    if (method === 'POST' && pathname === '/api/auth/login') {
      assertSameOriginForMutation(req);
      if (!enforceRateLimit(req, res, RATE_LIMIT_RULES.authLogin)) return true;
      const body = await readJsonBody<{ mobileNumber?: string; pin?: string; role?: string }>(req);
      if (!body.mobileNumber || !body.pin) {
        throw new Error('BAD_REQUEST: mobileNumber and pin are required.');
      }
      const acctLimit = checkRateLimitByKey(
        body.mobileNumber.trim(),
        RATE_LIMIT_RULES.authLoginAccount,
      );
      if (!acctLimit.allowed) {
        res.setHeader('Retry-After', String(acctLimit.retryAfterSeconds));
        sendJson(res, 429, {
          error: 'Too many login attempts for this account. Please wait before trying again.',
          retryAfterSeconds: acctLimit.retryAfterSeconds,
        });
        return true;
      }
      const login = authenticateAndCreateSession({
        mobileNumber: body.mobileNumber,
        pin: body.pin,
        expectedRole: body.role,
      });
      res.setHeader('Set-Cookie', login.cookieHeader);
      sendJson(res, 200, {
        token: login.token,
        expiresAt: login.expiresAt,
        actor: login.actor,
      });
      return true;
    }

    if (method === 'GET' && pathname === '/api/auth/me') {
      const actor = requireAuthenticatedActor(req);
      sendJson(res, 200, { actor });
      return true;
    }

    if (method === 'POST' && pathname === '/api/auth/logout') {
      assertSameOriginForMutation(req);
      const actor = authenticateRequest(req);
      if (actor) revokeSession(actor.sessionId, 'User logout');
      res.setHeader('Set-Cookie', buildLogoutCookieHeader());
      sendJson(res, 200, { ok: true });
      return true;
    }

    if (method === 'POST' && pathname === '/api/auth/revoke-all') {
      assertSameOriginForMutation(req);
      const actor = requireAuthenticatedActor(req);
      const count = revokeAllUserSessions(actor.id, 'User revoked all sessions');
      res.setHeader('Set-Cookie', buildLogoutCookieHeader());
      sendJson(res, 200, { ok: true, revokedCount: count });
      return true;
    }

    /* -------------------- 2. Public QR & PDF SHA-256 verification (no PII) -------------------- */
    if (method === 'GET' && pathname.startsWith('/api/verify/') && pathname !== '/api/verify/pdf') {
      if (!enforceRateLimit(req, res, RATE_LIMIT_RULES.publicVerify)) return true;
      const result = verifyLicenceByToken(decodeURIComponent(pathname.slice('/api/verify/'.length)));
      sendJson(res, result.found ? 200 : 404, result);
      return true;
    }

    if (method === 'POST' && pathname === '/api/verify/pdf') {
      if (!enforceRateLimit(req, res, RATE_LIMIT_RULES.publicVerify)) return true;
      const contentType = (req.headers['content-type'] || '').toLowerCase();
      let pdf: Buffer;
      if (contentType.includes('application/json')) {
        const body = await readJsonBody<{ pdfBase64?: string }>(req);
        if (!body.pdfBase64) throw new Error('BAD_REQUEST: pdfBase64 is required.');
        pdf = Buffer.from(body.pdfBase64, 'base64');
      } else {
        pdf = await readRequestBuffer(req);
      }
      if (!pdf.length || !pdf.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
        throw new Error('BAD_REQUEST: Uploaded file is not a valid PDF document.');
      }
      sendJson(res, 200, verifyUploadedLicencePdf(pdf));
      return true;
    }

    /* -------------------- 3. Protected licence APIs (verified backend session) -------------------- */
    if (!serviceTokenOk(req)) {
      sendJson(res, 401, { error: FRIENDLY.UNAUTHENTICATED.message });
      return true;
    }
    if (!enforceRateLimit(req, res, RATE_LIMIT_RULES.signingApi)) return true;

    if (method !== 'GET' && method !== 'HEAD') {
      assertSameOriginForMutation(req);
    }

    // Actor identity and role are ALWAYS derived from the verified server-side session / JWT.
    // Any client-supplied actor fields in the request body or query string are strictly ignored.
    const verifiedActor = requireAuthenticatedActor(req);
    const actor = {
      id: verifiedActor.id,
      name: verifiedActor.name,
      role: verifiedActor.role,
      designation: verifiedActor.designation,
      zone: verifiedActor.zone,
    };

    if (method === 'POST' && pathname === '/api/licences/issue') {
      const body = await readJsonBody<Omit<IssueLicenceInput, 'actor'>>(req);
      const detail = await issuePetLicence({
        ...body,
        actor,
        publicBaseUrl: getRequestOrigin(req),
      });
      sendJson(res, 201, detail);
      return true;
    }

    if (method === 'GET' && pathname.startsWith('/api/licences/by-registration/')) {
      const detail = getLicenceByRegistrationRef(
        decodeURIComponent(pathname.slice('/api/licences/by-registration/'.length)),
      );
      if (!detail) {
        sendJson(res, 404, { error: 'No issued licence found for this registration reference.' });
      } else {
        assertCanAccessLicence(actor, detail);
        sendJson(res, 200, detail);
      }
      return true;
    }

    // ---- system / administration (authorised approver-manager only) ----
    if (pathname.startsWith('/api/licences/system/')) {
      const route = pathname.slice('/api/licences/system/'.length);
      if (!canManageApprovers(actor)) {
        throw new Error('APPROVAL_AUTH_DENIED: System endpoints require an authorised administrator.');
      }
      if (method === 'GET' && route === 'security-status') {
        sendJson(res, 200, getSecurityStatus());
        return true;
      }
      if (method === 'GET' && route === 'audit/report') {
        sendJson(res, 200, verifyAuditIntegrity());
        return true;
      }
      const body = await readJsonBody<{
        reason?: string;
        userId?: string;
        role?: string;
        canApprove?: boolean;
        canManageApprovers?: boolean;
      }>(req);

      if (method === 'POST' && route === 'approvers/grant') {
        grantApproverAuthorisation({
          granter: actor,
          userId: String(body.userId),
          role: String(body.role),
          canApprove: Boolean(body.canApprove),
          canManageApprovers: Boolean(body.canManageApprovers),
        });
        sendJson(res, 200, { ok: true });
        return true;
      }
      if (method === 'POST' && route === 'approvers/revoke') {
        revokeApproverAuthorisation({
          revoker: actor,
          userId: String(body.userId),
          reason: body.reason || 'Revoked',
        });
        sendJson(res, 200, { ok: true });
        return true;
      }
      if (['audit/verify', 'audit/checkpoint', 'audit/restore'].includes(route) && method === 'POST') {
        const identity = { identity: `${actor.name} (${actor.id})`, role: actor.role };
        if (route === 'audit/verify') sendJson(res, 200, recordAuditVerification(identity));
        else if (route === 'audit/checkpoint') sendJson(res, 200, { checkpoint: createAuditCheckpoint(identity) });
        else sendJson(res, 200, restoreAuditFromBackup(identity));
        return true;
      }
    }

    // ---- per-licence routes ----
    const match = /^\/api\/licences\/([^/]+)(?:\/([^/]+))?$/.exec(pathname);
    if (match && match[1] !== 'system') {
      const licenceId = decodeURIComponent(match[1]);
      const action = match[2];

      if (method === 'GET' && !action) {
        const detail = getLicenceById(licenceId);
        if (!detail) {
          sendJson(res, 404, { error: 'Licence not found.' });
        } else {
          assertCanAccessLicence(actor, detail);
          sendJson(res, 200, detail);
        }
        return true;
      }

      if (method === 'GET' && action === 'download') {
        const detail = getLicenceById(licenceId);
        if (!detail) {
          sendJson(res, 404, { error: 'Licence not found.' });
          return true;
        }
        assertCanAccessLicence(actor, detail);
        const type = parsed.searchParams.get('type') === 'print' ? 'print' : 'official';
        const versionParam = parsed.searchParams.get('version');
        const versionNumber = versionParam ? Number(versionParam) : undefined;
        if (versionNumber !== undefined && (!Number.isInteger(versionNumber) || versionNumber < 1)) {
          throw new Error('BAD_REQUEST: Invalid version.');
        }
        const isInline = parsed.searchParams.get('inline') === '1';
        const file = downloadStoredLicencePdf({
          licenceId,
          type,
          versionNumber,
          actor,
          recordAuditDownload: !isInline,
        });
        const safeFilename = file.filename.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120) || 'licence.pdf';
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `${isInline ? 'inline' : 'attachment'}; filename="${safeFilename}"`);
        res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
        res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'self';");
        res.setHeader('X-Document-SHA256', file.sha256);
        res.setHeader('X-Document-Version', String(file.versionNumber));
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.end(file.bytes);
        return true;
      }

      if (method === 'POST' && action === 'amend') {
        const body = await readJsonBody<{
          reason: string;
          petUpdates?: Record<string, unknown>;
          ownerUpdates?: Record<string, unknown>;
          newExpiryDateIso?: string;
          idempotencyKey?: string;
        }>(req);
        sendJson(
          res,
          200,
          await issueNextLicenceVersion({
            licenceId,
            lifecycleAction: 'AMENDMENT',
            reason: body.reason || 'Authorised licence amendment',
            actor,
            petUpdates: body.petUpdates,
            ownerUpdates: body.ownerUpdates,
            newExpiryDateIso: body.newExpiryDateIso,
            publicBaseUrl: getRequestOrigin(req),
            idempotencyKey: body.idempotencyKey,
          }),
        );
        return true;
      }

      if (method === 'POST' && action === 'renew') {
        const body = await readJsonBody<{
          reason: string;
          newExpiryDateIso?: string;
          idempotencyKey?: string;
        }>(req);
        sendJson(
          res,
          200,
          await issueNextLicenceVersion({
            licenceId,
            lifecycleAction: 'RENEWAL',
            reason: body.reason || 'Annual licence renewal',
            actor,
            newExpiryDateIso: body.newExpiryDateIso,
            publicBaseUrl: getRequestOrigin(req),
            idempotencyKey: body.idempotencyKey,
          }),
        );
        return true;
      }

      if (method === 'POST' && action === 'status') {
        const body = await readJsonBody<{ status: StoredLicenceStatus; reason: string }>(req);
        if (!['ACTIVE', 'SUSPENDED', 'REVOKED'].includes(body.status)) {
          throw new Error('BAD_REQUEST: Invalid status.');
        }
        sendJson(
          res,
          200,
          changeLicenceStatus({
            licenceId,
            targetStatus: body.status,
            reason: body.reason || `Status updated to ${body.status}`,
            actor,
          }),
        );
        return true;
      }
    }

    sendJson(res, 404, { error: 'Unknown route.' });
    return true;
  } catch (err) {
    const { status, message, errorId } = describeError(err);
    sendJson(res, status, { error: message, errorId });
    return true;
  }
}
