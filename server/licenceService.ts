import crypto from 'node:crypto';
import fs from 'node:fs';
import { LICENCE_CONFIG } from './config.ts';
import { allocateNextLicenceNumber, getDb, runInTransaction } from './db.ts';
import {
  SYSTEM_AUDIT_ID,
  appendAuditEvent,
  createAuditCheckpoint,
  getLicenceAuditHistory,
  verifyAuditChain,
  verifyAuditIntegrity,
  type AuditChainVerificationResult,
} from './auditService.ts';
import { canApproveLicences, canOperateLicences } from './approvalAuthService.ts';
import { buildCertificateHtml, type LicenceOwnerSnapshot, type LicencePetSnapshot } from './certificateTemplate.ts';
import { renderCertificatePdf } from './pdfRenderer.ts';
import {
  computeSha256Hex,
  quarantineStoredFile,
  readStoredLicencePdf,
  scanObjectStore,
  storeImmutableLicencePdf,
} from './storageService.ts';
import { maybeFault } from './faults.ts';

export type StoredLicenceStatus = 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
export type EffectiveLicenceStatus = StoredLicenceStatus | 'EXPIRED';

export interface ActorContext {
  id: string;
  name: string;
  role: string;
  designation?: string;
}

export interface IssueLicenceInput {
  registrationRef: string;
  petId: string;
  applicationStatus: string;
  previousApplicationStatus?: string;
  issueDateIso?: string;
  expiryDateIso?: string;
  approvalNote?: string;
  actor: ActorContext;
  pet: LicencePetSnapshot;
  owner: LicenceOwnerSnapshot;
  publicBaseUrl?: string;
}

export interface LicenceRow {
  licence_id: string;
  licence_number: string;
  registration_ref: string;
  pet_id: string;
  current_version: number;
  status: StoredLicenceStatus;
  status_reason: string | null;
  issued_at: string;
  expires_at: string;
  issuing_corporation: string;
  issuing_department: string;
  approved_by_id: string;
  approved_by_name: string;
  approved_by_role: string;
  approved_by_designation: string;
  owner_snapshot_json: string;
  pet_snapshot_json: string;
  created_at: string;
  updated_at: string;
}

export interface LicenceVersionRow {
  version_id: string;
  licence_id: string;
  licence_number: string;
  version_number: number;
  document_type: string;
  issuance_model: 'OFFICER_APPROVAL' | 'LEGACY_PADES_SIGNED';
  lifecycle_action: 'INITIAL_ISSUE' | 'RENEWAL' | 'AMENDMENT';
  action_reason: string;
  previous_version_id: string | null;
  approval_reference: string;
  approval_event_id: string | null;
  issuing_actor_id: string;
  issuing_actor_role: string;
  verification_token: string;
  unsigned_pdf_sha256: string;
  signed_pdf_sha256: string;
  print_pdf_sha256: string;
  signed_pdf_bytes: number;
  print_pdf_bytes: number;
  signed_pdf_relpath: string;
  print_pdf_relpath: string;
  signing_cert_id: string | null;
  signing_cert_fingerprint: string | null;
  signature_validation_json: string;
  pdf_generated_at: string;
  signed_at: string;
  created_at: string;
  approved_by_name: string;
  approved_by_designation: string;
  issued_at_snapshot: string;
  expires_at_snapshot: string;
  owner_snapshot_json: string;
  pet_snapshot_json: string;
}

export interface LicenceVersionSummary {
  versionId: string;
  versionNumber: number;
  issuanceModel: 'OFFICER_APPROVAL' | 'LEGACY_PADES_SIGNED';
  lifecycleAction: 'INITIAL_ISSUE' | 'RENEWAL' | 'AMENDMENT';
  actionReason: string;
  approvalReference: string;
  approvalEventId: string | null;
  previousVersionId: string | null;
  verificationToken: string;
  pdfSha256: string;
  printPdfSha256: string;
  pdfGeneratedAt: string;
  approvedAt: string;
  approvedByName: string;
  approvedByDesignation: string;
  issuedAt: string;
  expiresAt: string;
}

export interface LicenceDetailResponse {
  licenceId: string;
  licenceNumber: string;
  registrationRef: string;
  petId: string;
  currentVersion: number;
  storedStatus: StoredLicenceStatus;
  effectiveStatus: EffectiveLicenceStatus;
  statusReason: string | null;
  issuedAt: string;
  expiresAt: string;
  issuingCorporation: string;
  issuingDepartment: string;
  approvedByName: string;
  approvedByDesignation: string;
  pet: LicencePetSnapshot;
  owner: LicenceOwnerSnapshot;
  versions: LicenceVersionSummary[];
  auditHistory: ReturnType<typeof getLicenceAuditHistory>;
  auditChainIntegrity: AuditChainVerificationResult;
}

export interface PublicVerificationResponse {
  found: boolean;
  authentic: boolean;
  /** Non-PII public fields only: owner name, mobile, email, address are strictly excluded */
  licenceNumber?: string;
  petName?: string;
  petSpecies?: string;
  issuingCorporation?: string;
  issuingDepartment?: string;
  approvedByName?: string;
  approvedByDesignation?: string;
  approvalDate?: string;
  approvalReference?: string;
  issueDate?: string;
  expiryDate?: string;
  currentStatus?: EffectiveLicenceStatus;
  documentVersion?: number;
  latestVersion?: number;
  isSupersededVersion?: boolean;
  issuanceModel?: 'OFFICER_APPROVAL' | 'LEGACY_PADES_SIGNED';
  warning?: string;
}

export interface UploadedPdfVerificationResponse {
  uploadedPdfSha256: string;
  exactOriginalMatch: boolean;
  matchedVariant?: 'official' | 'print-ready';
  issuanceModel?: 'OFFICER_APPROVAL' | 'LEGACY_PADES_SIGNED';
  matchedLicence?: {
    licenceNumber: string;
    petName: string;
    petSpecies: string;
    issuingCorporation: string;
    approvedByName: string;
    approvedByDesignation: string;
    approvalDate: string;
    issueDate: string;
    expiryDate: string;
    currentStatus: EffectiveLicenceStatus;
    documentVersion: number;
    latestVersion: number;
    isSupersededVersion: boolean;
  };
  verdict:
    | 'EXACT_ORIGINAL_MATCH_ACTIVE'
    | 'EXACT_ORIGINAL_MATCH_INACTIVE'
    | 'PDF_MISMATCH_OR_UNRECOGNIZED';
  summary: string;
}

/* ------------------------------------------------------------------------------------ */
/* Helpers                                                                               */
/* ------------------------------------------------------------------------------------ */

export function computeEffectiveStatus(
  storedStatus: StoredLicenceStatus,
  expiresAtIso: string,
  now: Date = new Date(),
): EffectiveLicenceStatus {
  if (storedStatus === 'REVOKED') return 'REVOKED';
  if (storedStatus === 'SUSPENDED') return 'SUSPENDED';
  const expiryTime = new Date(expiresAtIso).getTime();
  if (!Number.isNaN(expiryTime) && expiryTime < now.getTime()) return 'EXPIRED';
  return 'ACTIVE';
}

function addOneYearIso(iso: string): string {
  const d = new Date(iso);
  d.setUTCFullYear(d.getUTCFullYear() + 1);
  return d.toISOString();
}

function buildVerificationUrl(token: string, baseUrl?: string): string {
  const origin = (baseUrl || LICENCE_CONFIG.publicBaseUrl).replace(/\/+$/, '');
  return `${origin}/?verifyToken=${encodeURIComponent(token)}`;
}

const actorIdent = (a: ActorContext) => `${a.name} (${a.id})`;

function failureCode(err: unknown): string {
  const m = err instanceof Error ? /^([A-Z][A-Z0-9_]{2,})[:]/.exec(err.message) : null;
  return m ? m[1] : 'INTERNAL_ERROR';
}

function makeApprovalReference(registrationRef: string, actorId: string, atIso: string): string {
  const h = crypto
    .createHash('sha256')
    .update(`${registrationRef}|${actorId}|${atIso}|${crypto.randomUUID()}`)
    .digest('hex');
  return `APR-${atIso.slice(0, 4)}-${h.slice(0, 10).toUpperCase()}`;
}

function designationFor(actor: ActorContext): string {
  return (
    actor.designation?.trim() ||
    (actor.role === 'Admin'
      ? 'Municipal Health Administrator'
      : LICENCE_CONFIG.defaultOfficerDesignation)
  );
}

function mapVersionRow(v: LicenceVersionRow): LicenceVersionSummary {
  return {
    versionId: v.version_id,
    versionNumber: v.version_number,
    issuanceModel: v.issuance_model ?? 'OFFICER_APPROVAL',
    lifecycleAction: v.lifecycle_action,
    actionReason: v.action_reason,
    approvalReference: v.approval_reference,
    approvalEventId: v.approval_event_id ?? null,
    previousVersionId: v.previous_version_id,
    verificationToken: v.verification_token,
    pdfSha256: v.signed_pdf_sha256,
    printPdfSha256: v.print_pdf_sha256,
    pdfGeneratedAt: v.pdf_generated_at,
    approvedAt: v.signed_at,
    approvedByName: v.approved_by_name,
    approvedByDesignation: v.approved_by_designation,
    issuedAt: v.issued_at_snapshot,
    expiresAt: v.expires_at_snapshot,
  };
}

function buildLicenceDetail(licenceRow: LicenceRow): LicenceDetailResponse {
  const db = getDb();
  const versions = db
    .prepare('SELECT * FROM licence_versions WHERE licence_id = ? ORDER BY version_number DESC')
    .all(licenceRow.licence_id) as unknown as LicenceVersionRow[];
  return {
    licenceId: licenceRow.licence_id,
    licenceNumber: licenceRow.licence_number,
    registrationRef: licenceRow.registration_ref,
    petId: licenceRow.pet_id,
    currentVersion: licenceRow.current_version,
    storedStatus: licenceRow.status,
    effectiveStatus: computeEffectiveStatus(licenceRow.status, licenceRow.expires_at),
    statusReason: licenceRow.status_reason,
    issuedAt: licenceRow.issued_at,
    expiresAt: licenceRow.expires_at,
    issuingCorporation: licenceRow.issuing_corporation,
    issuingDepartment: licenceRow.issuing_department,
    approvedByName: licenceRow.approved_by_name,
    approvedByDesignation: licenceRow.approved_by_designation,
    pet: JSON.parse(licenceRow.pet_snapshot_json) as LicencePetSnapshot,
    owner: JSON.parse(licenceRow.owner_snapshot_json) as LicenceOwnerSnapshot,
    versions: versions.map(mapVersionRow),
    auditHistory: getLicenceAuditHistory(licenceRow.licence_id),
    auditChainIntegrity: verifyAuditChain(licenceRow.licence_id),
  };
}

/* ------------------------------------------------------------------------------------ */
/* Idempotent slot reservation                                                           */
/* ------------------------------------------------------------------------------------ */

interface IssuanceRequestRow {
  request_id: string;
  slot_key: string;
  client_idempotency_key: string | null;
  action: string;
  licence_id: string;
  licence_number: string;
  registration_ref: string;
  target_version: number;
  state: 'RESERVED' | 'COMMITTED' | 'FAILED';
  attempts: number;
  actor_id: string;
  updated_at: string;
}

interface Reservation {
  requestId: string;
  licenceId: string;
  licenceNumber: string;
  resumed: boolean;
}

function reserveSlot(p: {
  slotKey: string;
  clientKey?: string;
  action: string;
  registrationRef: string;
  targetVersion: number;
  actorId: string;
  makeIds: () => { licenceId: string; licenceNumber: string };
}): Reservation {
  const db = getDb();
  return runInTransaction(() => {
    const now = new Date().toISOString();
    const requestId = `req-${crypto.randomUUID()}`;
    const existing = db
      .prepare('SELECT * FROM issuance_requests WHERE slot_key = ?')
      .get(p.slotKey) as unknown as IssuanceRequestRow | undefined;
    if (!existing) {
      const ids = p.makeIds();
      db.prepare(
        `INSERT INTO issuance_requests (request_id, slot_key, client_idempotency_key, action, licence_id, licence_number,
           registration_ref, target_version, state, attempts, actor_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'RESERVED', 1, ?, ?, ?)`,
      ).run(
        requestId,
        p.slotKey,
        p.clientKey ?? null,
        p.action,
        ids.licenceId,
        ids.licenceNumber,
        p.registrationRef,
        p.targetVersion,
        p.actorId,
        now,
        now,
      );
      return { requestId, licenceId: ids.licenceId, licenceNumber: ids.licenceNumber, resumed: false };
    }
    if (existing.state === 'COMMITTED') {
      throw new Error('ISSUANCE_CONFLICT: This licence version has already been issued. Reload the licence.');
    }
    if (existing.state === 'RESERVED') {
      const age = Date.now() - Date.parse(existing.updated_at);
      if (age < LICENCE_CONFIG.issuanceStaleMs) {
        throw new Error('ISSUANCE_IN_PROGRESS: Another issuance for this licence is already in progress.');
      }
    }
    db.prepare(
      `UPDATE issuance_requests SET request_id = ?, state = 'RESERVED', attempts = attempts + 1, actor_id = ?,
         updated_at = ?, failure_reason = NULL WHERE slot_key = ?`,
    ).run(requestId, p.actorId, now, p.slotKey);
    return { requestId, licenceId: existing.licence_id, licenceNumber: existing.licence_number, resumed: true };
  });
}

function markRequest(
  requestId: string,
  state: 'COMMITTED' | 'FAILED' | 'RECOVERY_REQUIRED',
  reason?: string,
): void {
  getDb()
    .prepare('UPDATE issuance_requests SET state = ?, updated_at = ?, failure_reason = ? WHERE request_id = ?')
    .run(state, new Date().toISOString(), reason ?? null, requestId);
}

/* ------------------------------------------------------------------------------------ */
/* Render & write-once store one approved version (no PAdES PDF signing)                 */
/* ------------------------------------------------------------------------------------ */

interface BuiltVersion {
  versionId: string;
  verificationToken: string;
  pdfSha256: string;
  printPdfSha256: string;
  pdfBytes: number;
  printPdfBytes: number;
  pdfRelPath: string;
  printPdfRelPath: string;
  pdfGeneratedAt: string;
}

interface AuditCtx {
  licenceId: string;
  licenceNumber: string;
  registrationRef: string;
}

function quarantineArtifacts(rels: string[], ctx: AuditCtx, actor: ActorContext, reason: string): boolean {
  let allCleaned = true;
  for (const rel of rels) {
    const moved = quarantineStoredFile(rel, reason);
    if (moved) {
      appendAuditEvent({
        licenceId: ctx.licenceId,
        licenceNumber: ctx.licenceNumber,
        registrationRef: ctx.registrationRef,
        eventType: 'ARTIFACT_QUARANTINED',
        actorIdentity: actorIdent(actor),
        actorRole: actor.role,
        metadata: { reason, original: rel, quarantinedAs: moved },
      });
    } else {
      allCleaned = false;
    }
  }
  return allCleaned;
}

async function renderAndStoreApprovedVersion(p: {
  ctx: AuditCtx;
  versionNumber: number;
  lifecycleAction: 'INITIAL_ISSUE' | 'RENEWAL' | 'AMENDMENT';
  issueDateIso: string;
  expiryDateIso: string;
  approvalDateIso: string;
  approvalReference: string;
  status: EffectiveLicenceStatus;
  actor: ActorContext;
  pet: LicencePetSnapshot;
  owner: LicenceOwnerSnapshot;
  publicBaseUrl?: string;
}): Promise<BuiltVersion> {
  const storedRels: string[] = [];
  try {
    const verificationToken = crypto.randomBytes(24).toString('base64url');
    const verificationUrl = buildVerificationUrl(verificationToken, p.publicBaseUrl);
    const designation = designationFor(p.actor);
    const common = {
      licenceNumber: p.ctx.licenceNumber,
      registrationRef: p.ctx.registrationRef,
      versionNumber: p.versionNumber,
      lifecycleAction: p.lifecycleAction,
      issueDateIso: p.issueDateIso,
      expiryDateIso: p.expiryDateIso,
      approvalDateIso: p.approvalDateIso,
      approvalReference: p.approvalReference,
      status: p.status,
      officerName: p.actor.name,
      officerDesignation: designation,
      verificationToken,
      verificationUrl,
      pet: p.pet,
      owner: p.owner,
    };

    maybeFault('render');
    const officialHtml = await buildCertificateHtml({ ...common, variant: 'official' });
    const { pdf: officialPdf } = await renderCertificatePdf(officialHtml, {
      title: `${p.ctx.licenceNumber} v${p.versionNumber}`,
    });
    const pdfGeneratedAt = new Date().toISOString();

    const printHtml = await buildCertificateHtml({ ...common, variant: 'print' });
    const { pdf: printPdf } = await renderCertificatePdf(printHtml, {
      title: `${p.ctx.licenceNumber} v${p.versionNumber} Print-Ready`,
    });

    const storedOfficial = storeImmutableLicencePdf({
      licenceNumber: p.ctx.licenceNumber,
      versionNumber: p.versionNumber,
      variant: 'official',
      pdfBytes: officialPdf,
    });
    storedRels.push(storedOfficial.relPath);

    const storedPrint = storeImmutableLicencePdf({
      licenceNumber: p.ctx.licenceNumber,
      versionNumber: p.versionNumber,
      variant: 'print-ready',
      pdfBytes: printPdf,
    });
    storedRels.push(storedPrint.relPath);

    return {
      versionId: `ver-${crypto.randomUUID()}`,
      verificationToken,
      pdfSha256: storedOfficial.sha256,
      printPdfSha256: storedPrint.sha256,
      pdfBytes: storedOfficial.byteLength,
      printPdfBytes: storedPrint.byteLength,
      pdfRelPath: storedOfficial.relPath,
      printPdfRelPath: storedPrint.relPath,
      pdfGeneratedAt,
    };
  } catch (err) {
    const code = failureCode(err);
    try {
      quarantineArtifacts(storedRels, p.ctx, p.actor, `issuance failed: ${code}`);
      appendAuditEvent({
        licenceId: p.ctx.licenceId,
        licenceNumber: p.ctx.licenceNumber,
        registrationRef: p.ctx.registrationRef,
        eventType: 'ISSUANCE_FAILED',
        actorIdentity: actorIdent(p.actor),
        actorRole: p.actor.role,
        metadata: { versionNumber: p.versionNumber, action: p.lifecycleAction, reasonCode: code },
      });
    } catch (auditErr) {
      console.error('[licence] failed to record issuance failure:', failureCode(auditErr));
    }
    throw err;
  }
}

function insertVersionRow(
  built: BuiltVersion,
  p: {
    licenceId: string;
    licenceNumber: string;
    versionNumber: number;
    action: 'INITIAL_ISSUE' | 'RENEWAL' | 'AMENDMENT';
    reason: string;
    previousVersionId: string | null;
    approvalReference: string;
    approvalEventId: string;
    approvedAtIso: string;
    actor: ActorContext;
    designation: string;
    issuedAtIso: string;
    expiresAtIso: string;
    owner: LicenceOwnerSnapshot;
    pet: LicencePetSnapshot;
  },
): void {
  getDb()
    .prepare(
      `INSERT INTO licence_versions (
        version_id, licence_id, licence_number, version_number, document_type, issuance_model,
        lifecycle_action, action_reason, previous_version_id, approval_reference, approval_event_id,
        issuing_actor_id, issuing_actor_role, verification_token,
        unsigned_pdf_sha256, signed_pdf_sha256, print_pdf_sha256, signed_pdf_bytes, print_pdf_bytes,
        signed_pdf_relpath, print_pdf_relpath, signing_cert_id, signing_cert_fingerprint,
        signature_validation_json, pdf_generated_at, signed_at, created_at,
        approved_by_name, approved_by_designation, issued_at_snapshot, expires_at_snapshot,
        owner_snapshot_json, pet_snapshot_json
      ) VALUES (?, ?, ?, ?, 'PET_REGISTRATION_LICENCE', 'OFFICER_APPROVAL', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, '{}', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      built.versionId,
      p.licenceId,
      p.licenceNumber,
      p.versionNumber,
      p.action,
      p.reason,
      p.previousVersionId,
      p.approvalReference,
      p.approvalEventId,
      p.actor.id,
      p.actor.role,
      built.verificationToken,
      built.pdfSha256,
      built.pdfSha256,
      built.printPdfSha256,
      built.pdfBytes,
      built.printPdfBytes,
      built.pdfRelPath,
      built.printPdfRelPath,
      built.pdfGeneratedAt,
      p.approvedAtIso,
      new Date().toISOString(),
      p.actor.name,
      p.designation,
      p.issuedAtIso,
      p.expiresAtIso,
      JSON.stringify(p.owner),
      JSON.stringify(p.pet),
    );
}

/* ------------------------------------------------------------------------------------ */
/* Issuance (Authorised Officer Approval)                                                */
/* ------------------------------------------------------------------------------------ */

const inflightIssuance = new Map<string, Promise<LicenceDetailResponse>>();
const licenceLocks = new Map<string, Promise<unknown>>();

function withLicenceLock<T>(licenceId: string, fn: () => Promise<T>): Promise<T> {
  const prev = licenceLocks.get(licenceId) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  licenceLocks.set(licenceId, next);
  void next
    .finally(() => {
      if (licenceLocks.get(licenceId) === next) licenceLocks.delete(licenceId);
    })
    .catch(() => undefined);
  return next;
}

export function issuePetLicence(input: IssueLicenceInput): Promise<LicenceDetailResponse> {
  const key = input.registrationRef;
  const inflight = inflightIssuance.get(key);
  if (inflight) return inflight;
  const run = doIssue(input).finally(() => inflightIssuance.delete(key));
  inflightIssuance.set(key, run);
  return run;
}

async function doIssue(input: IssueLicenceInput): Promise<LicenceDetailResponse> {
  const db = getDb();
  const rejectCtx = {
    licenceId: `reg:${input.registrationRef}`,
    licenceNumber: 'PENDING',
    registrationRef: input.registrationRef,
  };

  // 1. Enforce backend RBAC permission to approve & issue licences
  if (!canApproveLicences({ id: input.actor.id, name: input.actor.name, role: input.actor.role })) {
    appendAuditEvent({
      ...rejectCtx,
      eventType: 'APPROVAL_DENIED',
      actorIdentity: actorIdent(input.actor),
      actorRole: input.actor.role,
      metadata: { reasonCode: 'APPROVAL_AUTH_DENIED', applicationId: input.registrationRef },
    });
    throw new Error('APPROVAL_AUTH_DENIED: This account is not authorised to approve and issue licences.');
  }

  if (input.applicationStatus !== 'Approved') {
    appendAuditEvent({
      ...rejectCtx,
      eventType: 'ISSUANCE_REJECTED',
      actorIdentity: actorIdent(input.actor),
      actorRole: input.actor.role,
      metadata: { reasonCode: 'REGISTRATION_NOT_APPROVED', applicationStatus: input.applicationStatus },
    });
    throw new Error(
      `ISSUANCE_REJECTED: Only an approved pet registration can receive a licence (current status: "${input.applicationStatus}").`,
    );
  }

  const existing = db
    .prepare('SELECT * FROM licences WHERE registration_ref = ?')
    .get(input.registrationRef) as unknown as LicenceRow | undefined;
  if (existing) return buildLicenceDetail(existing);

  const approvedAtIso = new Date(input.issueDateIso || Date.now()).toISOString();
  const expiresAtIso = input.expiryDateIso
    ? new Date(input.expiryDateIso).toISOString()
    : addOneYearIso(approvedAtIso);
  const approvalReference = makeApprovalReference(input.registrationRef, input.actor.id, approvedAtIso);
  const designation = designationFor(input.actor);

  const reservation = reserveSlot({
    slotKey: `ISSUE:${input.registrationRef}`,
    action: 'ISSUE',
    registrationRef: input.registrationRef,
    targetVersion: 1,
    actorId: input.actor.id,
    makeIds: () => ({
      licenceId: `lic-${crypto.randomUUID()}`,
      licenceNumber: allocateNextLicenceNumber(new Date(approvedAtIso).getUTCFullYear()),
    }),
  });
  const ctx: AuditCtx = {
    licenceId: reservation.licenceId,
    licenceNumber: reservation.licenceNumber,
    registrationRef: input.registrationRef,
  };

  // 2. Record the officer approval event BEFORE generating the certificate
  let approvalEventId: string;
  try {
    approvalEventId = runInTransaction(() => {
      const base = { ...ctx, actorIdentity: actorIdent(input.actor), actorRole: input.actor.role };
      appendAuditEvent({
        ...base,
        eventType: 'LICENCE_ISSUANCE_REQUESTED',
        metadata: { requestId: reservation.requestId, resumed: reservation.resumed, petId: input.petId },
      });
      const approvalEvt = appendAuditEvent({
        ...base,
        eventType: 'OFFICER_APPROVAL_RECORDED',
        utcTimestamp: approvedAtIso,
        metadata: {
          applicationId: input.registrationRef,
          approvalReference,
          officerId: input.actor.id,
          officerName: input.actor.name,
          officerDesignation: designation,
          decision: 'APPROVED',
          previousApplicationStatus: input.previousApplicationStatus || 'Pending Verification',
          newApplicationStatus: 'Approved',
          documentVersion: 1,
          approvalNote: input.approvalNote?.trim() ?? '',
          expiresAt: expiresAtIso,
        },
      });
      return approvalEvt.event_id;
    });
  } catch (err) {
    markRequest(reservation.requestId, 'FAILED', failureCode(err));
    throw err;
  }

  // 3. Render A4 landscape PDFs, compute SHA-256, and store atomically in write-once storage
  let built: BuiltVersion;
  try {
    built = await renderAndStoreApprovedVersion({
      ctx,
      versionNumber: 1,
      lifecycleAction: 'INITIAL_ISSUE',
      issueDateIso: approvedAtIso,
      expiryDateIso: expiresAtIso,
      approvalDateIso: approvedAtIso,
      approvalReference,
      status: computeEffectiveStatus('ACTIVE', expiresAtIso),
      actor: input.actor,
      pet: input.pet,
      owner: input.owner,
      publicBaseUrl: input.publicBaseUrl,
    });
  } catch (err) {
    markRequest(reservation.requestId, 'FAILED', failureCode(err));
    throw err;
  }

  // 4. Atomically commit licence, version, and issuance audit events
  try {
    runInTransaction(() => {
      db.prepare(
        `INSERT INTO licences (
          licence_id, licence_number, registration_ref, pet_id, current_version, status, status_reason,
          issued_at, expires_at, issuing_corporation, issuing_department, approved_by_id, approved_by_name,
          approved_by_role, approved_by_designation, owner_snapshot_json, pet_snapshot_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 1, 'ACTIVE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        ctx.licenceId,
        ctx.licenceNumber,
        input.registrationRef,
        input.petId,
        input.approvalNote?.trim() || 'Approved by authorised municipal officer',
        approvedAtIso,
        expiresAtIso,
        LICENCE_CONFIG.corporationName,
        LICENCE_CONFIG.departmentName,
        input.actor.id,
        input.actor.name,
        input.actor.role,
        designation,
        JSON.stringify(input.owner),
        JSON.stringify(input.pet),
        approvedAtIso,
        approvedAtIso,
      );
      insertVersionRow(built, {
        licenceId: ctx.licenceId,
        licenceNumber: ctx.licenceNumber,
        versionNumber: 1,
        action: 'INITIAL_ISSUE',
        reason: input.approvalNote?.trim() || 'Initial municipal approval and licence issuance',
        previousVersionId: null,
        approvalReference,
        approvalEventId,
        approvedAtIso,
        actor: input.actor,
        designation,
        issuedAtIso: approvedAtIso,
        expiresAtIso,
        owner: input.owner,
        pet: input.pet,
      });
      const base = { ...ctx, actorIdentity: actorIdent(input.actor), actorRole: input.actor.role };
      appendAuditEvent({
        ...base,
        eventType: 'PDF_GENERATED',
        utcTimestamp: built.pdfGeneratedAt,
        metadata: { versionNumber: 1, pdfSha256: built.pdfSha256, printPdfSha256: built.printPdfSha256 },
      });
      appendAuditEvent({
        ...base,
        eventType: 'ORIGINAL_PDF_STORED',
        metadata: {
          versionNumber: 1,
          pdfSha256: built.pdfSha256,
          pdfBytes: built.pdfBytes,
          printPdfSha256: built.printPdfSha256,
          storageRef: built.pdfRelPath,
        },
      });
      appendAuditEvent({
        ...base,
        eventType: 'LICENCE_ISSUED',
        metadata: {
          versionNumber: 1,
          approvalEventId,
          approvalReference,
          approvedByName: input.actor.name,
          approvedByDesignation: designation,
          verificationTokenPrefix: built.verificationToken.slice(0, 8),
          pdfSha256: built.pdfSha256,
        },
      });
      maybeFault('commit');
      markRequest(reservation.requestId, 'COMMITTED');
    });
  } catch (err) {
    const code = failureCode(err);
    const cleaned = quarantineArtifacts(
      [built.pdfRelPath, built.printPdfRelPath],
      ctx,
      input.actor,
      `commit failed: ${code}`,
    );
    appendAuditEvent({
      ...ctx,
      eventType: 'ISSUANCE_FAILED',
      actorIdentity: actorIdent(input.actor),
      actorRole: input.actor.role,
      metadata: { versionNumber: 1, reasonCode: `COMMIT_FAILED:${code}`, recoveryRequired: !cleaned },
    });
    markRequest(reservation.requestId, cleaned ? 'FAILED' : 'RECOVERY_REQUIRED', code);
    throw err;
  }

  try {
    createAuditCheckpoint();
  } catch (err) {
    console.error('[audit] checkpoint failed:', failureCode(err));
  }
  return buildLicenceDetail(
    db.prepare('SELECT * FROM licences WHERE licence_id = ?').get(ctx.licenceId) as unknown as LicenceRow,
  );
}

/* ------------------------------------------------------------------------------------ */
/* Amendment & renewal (new version, previous versions untouched)                        */
/* ------------------------------------------------------------------------------------ */

export function issueNextLicenceVersion(params: {
  licenceId: string;
  lifecycleAction: 'AMENDMENT' | 'RENEWAL';
  reason: string;
  actor: ActorContext;
  newExpiryDateIso?: string;
  petUpdates?: Partial<LicencePetSnapshot>;
  ownerUpdates?: Partial<LicenceOwnerSnapshot>;
  publicBaseUrl?: string;
  idempotencyKey?: string;
}): Promise<LicenceDetailResponse> {
  return withLicenceLock(params.licenceId, () => doIssueNext(params));
}

async function doIssueNext(
  params: Parameters<typeof issueNextLicenceVersion>[0],
): Promise<LicenceDetailResponse> {
  if (!canApproveLicences({ id: params.actor.id, name: params.actor.name, role: params.actor.role })) {
    throw new Error('APPROVAL_AUTH_DENIED: This account is not authorised to approve amendments or renewals.');
  }
  const db = getDb();
  const current = db
    .prepare('SELECT * FROM licences WHERE licence_id = ?')
    .get(params.licenceId) as unknown as LicenceRow | undefined;
  if (!current) throw new Error(`LICENCE_NOT_FOUND: Licence ${params.licenceId} does not exist.`);

  if (params.idempotencyKey) {
    const done = db
      .prepare(
        "SELECT 1 AS ok FROM issuance_requests WHERE client_idempotency_key = ? AND state = 'COMMITTED' AND licence_id = ?",
      )
      .get(`${params.licenceId}:${params.idempotencyKey}`, params.licenceId);
    if (done) return buildLicenceDetail(current);
  }
  if (current.status === 'REVOKED') {
    throw new Error(`LIFECYCLE_BLOCKED: Revoked licence ${current.licence_number} cannot be amended or renewed.`);
  }

  const ctx: AuditCtx = {
    licenceId: current.licence_id,
    licenceNumber: current.licence_number,
    registrationRef: current.registration_ref,
  };
  const nextVersion = current.current_version + 1;
  const approvedAtIso = new Date().toISOString();
  const designation = designationFor(params.actor);
  const approvalReference = makeApprovalReference(current.registration_ref, params.actor.id, approvedAtIso);
  const reason = params.reason.trim() || `${params.lifecycleAction} authorised by officer`;

  const updatedPet: LicencePetSnapshot = {
    ...(JSON.parse(current.pet_snapshot_json) as LicencePetSnapshot),
    ...(params.petUpdates ?? {}),
  };
  const updatedOwner: LicenceOwnerSnapshot = {
    ...(JSON.parse(current.owner_snapshot_json) as LicenceOwnerSnapshot),
    ...(params.ownerUpdates ?? {}),
  };
  const nextExpiryIso =
    params.lifecycleAction === 'RENEWAL'
      ? params.newExpiryDateIso
        ? new Date(params.newExpiryDateIso).toISOString()
        : addOneYearIso(approvedAtIso)
      : params.newExpiryDateIso
        ? new Date(params.newExpiryDateIso).toISOString()
        : current.expires_at;

  const reservation = reserveSlot({
    slotKey: `${current.licence_id}:v${nextVersion}`,
    clientKey: params.idempotencyKey ? `${params.licenceId}:${params.idempotencyKey}` : undefined,
    action: params.lifecycleAction,
    registrationRef: current.registration_ref,
    targetVersion: nextVersion,
    actorId: params.actor.id,
    makeIds: () => ({ licenceId: current.licence_id, licenceNumber: current.licence_number }),
  });

  let approvalEventId: string;
  try {
    approvalEventId = appendAuditEvent({
      ...ctx,
      actorIdentity: actorIdent(params.actor),
      actorRole: params.actor.role,
      eventType: 'OFFICER_APPROVAL_RECORDED',
      utcTimestamp: approvedAtIso,
      metadata: {
        applicationId: current.registration_ref,
        approvalReference,
        officerId: params.actor.id,
        officerName: params.actor.name,
        officerDesignation: designation,
        decision: params.lifecycleAction,
        previousApplicationStatus: current.status,
        newApplicationStatus: current.status,
        documentVersion: nextVersion,
        reason,
      },
    }).event_id;
  } catch (err) {
    markRequest(reservation.requestId, 'FAILED', failureCode(err));
    throw err;
  }

  let built: BuiltVersion;
  try {
    built = await renderAndStoreApprovedVersion({
      ctx,
      versionNumber: nextVersion,
      lifecycleAction: params.lifecycleAction,
      issueDateIso: approvedAtIso,
      expiryDateIso: nextExpiryIso,
      approvalDateIso: approvedAtIso,
      approvalReference,
      status: computeEffectiveStatus(current.status, nextExpiryIso),
      actor: params.actor,
      pet: updatedPet,
      owner: updatedOwner,
      publicBaseUrl: params.publicBaseUrl,
    });
  } catch (err) {
    markRequest(reservation.requestId, 'FAILED', failureCode(err));
    throw err;
  }

  try {
    runInTransaction(() => {
      const previous = db
        .prepare('SELECT version_id FROM licence_versions WHERE licence_id = ? AND version_number = ?')
        .get(current.licence_id, current.current_version) as { version_id: string } | undefined;
      const upd = db
        .prepare(
          `UPDATE licences SET current_version = ?, expires_at = ?, approved_by_id = ?, approved_by_name = ?,
             approved_by_role = ?, approved_by_designation = ?, owner_snapshot_json = ?, pet_snapshot_json = ?, updated_at = ?
           WHERE licence_id = ? AND current_version = ?`,
        )
        .run(
          nextVersion,
          nextExpiryIso,
          params.actor.id,
          params.actor.name,
          params.actor.role,
          designation,
          JSON.stringify(updatedOwner),
          JSON.stringify(updatedPet),
          approvedAtIso,
          current.licence_id,
          current.current_version,
        );
      if (Number(upd.changes) !== 1) {
        throw new Error('VERSION_CONFLICT: The licence changed while this version was being issued.');
      }
      insertVersionRow(built, {
        licenceId: current.licence_id,
        licenceNumber: current.licence_number,
        versionNumber: nextVersion,
        action: params.lifecycleAction,
        reason,
        previousVersionId: previous?.version_id ?? null,
        approvalReference,
        approvalEventId,
        approvedAtIso,
        actor: params.actor,
        designation,
        issuedAtIso: approvedAtIso,
        expiresAtIso: nextExpiryIso,
        owner: updatedOwner,
        pet: updatedPet,
      });
      const base = { ...ctx, actorIdentity: actorIdent(params.actor), actorRole: params.actor.role };
      appendAuditEvent({
        ...base,
        eventType: 'ORIGINAL_PDF_STORED',
        metadata: {
          versionNumber: nextVersion,
          pdfSha256: built.pdfSha256,
          pdfBytes: built.pdfBytes,
          printPdfSha256: built.printPdfSha256,
          storageRef: built.pdfRelPath,
        },
      });
      appendAuditEvent({
        ...base,
        eventType: params.lifecycleAction === 'RENEWAL' ? 'LICENCE_RENEWED' : 'LICENCE_AMENDED',
        metadata: {
          previousVersion: current.current_version,
          newVersion: nextVersion,
          approvalEventId,
          approvalReference,
          reason,
          newExpiresAt: nextExpiryIso,
          pdfSha256: built.pdfSha256,
        },
      });
      maybeFault('amend-commit');
      markRequest(reservation.requestId, 'COMMITTED');
    });
  } catch (err) {
    const code = failureCode(err);
    const cleaned = quarantineArtifacts(
      [built.pdfRelPath, built.printPdfRelPath],
      ctx,
      params.actor,
      `amend commit failed: ${code}`,
    );
    appendAuditEvent({
      ...ctx,
      eventType: 'ISSUANCE_FAILED',
      actorIdentity: actorIdent(params.actor),
      actorRole: params.actor.role,
      metadata: { versionNumber: nextVersion, reasonCode: `COMMIT_FAILED:${code}`, recoveryRequired: !cleaned },
    });
    markRequest(reservation.requestId, cleaned ? 'FAILED' : 'RECOVERY_REQUIRED', code);
    throw err;
  }

  try {
    createAuditCheckpoint();
  } catch (err) {
    console.error('[audit] checkpoint failed:', failureCode(err));
  }
  return buildLicenceDetail(
    db.prepare('SELECT * FROM licences WHERE licence_id = ?').get(current.licence_id) as unknown as LicenceRow,
  );
}

/* ------------------------------------------------------------------------------------ */
/* Status changes (never touch issued PDFs)                                              */
/* ------------------------------------------------------------------------------------ */

export function changeLicenceStatus(params: {
  licenceId: string;
  targetStatus: StoredLicenceStatus;
  reason: string;
  actor: ActorContext;
}): LicenceDetailResponse {
  if (!canOperateLicences({ id: params.actor.id, name: params.actor.name, role: params.actor.role })) {
    throw new Error('APPROVAL_AUTH_DENIED: This account is not authorised to change licence status.');
  }
  const db = getDb();
  const current = db
    .prepare('SELECT * FROM licences WHERE licence_id = ?')
    .get(params.licenceId) as unknown as LicenceRow | undefined;
  if (!current) throw new Error(`LICENCE_NOT_FOUND: Licence ${params.licenceId} does not exist.`);
  if (current.status === 'REVOKED') {
    throw new Error(
      `REVOCATION_PERMANENT: Licence ${current.licence_number} is REVOKED and cannot be changed to ${params.targetStatus}.`,
    );
  }
  if (current.status === params.targetStatus) return buildLicenceDetail(current);

  const nowIso = new Date().toISOString();
  const eventType =
    params.targetStatus === 'REVOKED'
      ? 'LICENCE_REVOKED'
      : params.targetStatus === 'SUSPENDED'
        ? 'LICENCE_SUSPENDED'
        : 'LICENCE_REACTIVATED';
  runInTransaction(() => {
    db.prepare('UPDATE licences SET status = ?, status_reason = ?, updated_at = ? WHERE licence_id = ?').run(
      params.targetStatus,
      params.reason.trim(),
      nowIso,
      current.licence_id,
    );
    appendAuditEvent({
      licenceId: current.licence_id,
      licenceNumber: current.licence_number,
      registrationRef: current.registration_ref,
      eventType,
      actorIdentity: actorIdent(params.actor),
      actorRole: params.actor.role,
      metadata: {
        previousStatus: current.status,
        newStatus: params.targetStatus,
        reason: params.reason.trim(),
      },
    });
  });
  try {
    createAuditCheckpoint();
  } catch (err) {
    console.error('[audit] checkpoint failed:', failureCode(err));
  }
  return buildLicenceDetail(
    db.prepare('SELECT * FROM licences WHERE licence_id = ?').get(current.licence_id) as unknown as LicenceRow,
  );
}

/* ------------------------------------------------------------------------------------ */
/* Reads & downloads (SHA-256 verified before release)                                   */
/* ------------------------------------------------------------------------------------ */

export function getLicenceByRegistrationRef(registrationRef: string): LicenceDetailResponse | null {
  const row = getDb()
    .prepare('SELECT * FROM licences WHERE registration_ref = ?')
    .get(registrationRef) as unknown as LicenceRow | undefined;
  return row ? buildLicenceDetail(row) : null;
}

export function getLicenceById(licenceId: string): LicenceDetailResponse | null {
  const row = getDb()
    .prepare('SELECT * FROM licences WHERE licence_id = ?')
    .get(licenceId) as unknown as LicenceRow | undefined;
  return row ? buildLicenceDetail(row) : null;
}

export function downloadStoredLicencePdf(params: {
  licenceId: string;
  type: 'official' | 'print';
  versionNumber?: number;
  actor: ActorContext;
  recordAuditDownload?: boolean;
}): { bytes: Buffer; filename: string; sha256: string; versionNumber: number } {
  const db = getDb();
  const licence = db
    .prepare('SELECT * FROM licences WHERE licence_id = ?')
    .get(params.licenceId) as unknown as LicenceRow | undefined;
  if (!licence) throw new Error(`LICENCE_NOT_FOUND: Licence ${params.licenceId} does not exist.`);
  const targetVersion = params.versionNumber ?? licence.current_version;
  const v = db
    .prepare('SELECT * FROM licence_versions WHERE licence_id = ? AND version_number = ?')
    .get(licence.licence_id, targetVersion) as unknown as LicenceVersionRow | undefined;
  if (!v) {
    throw new Error(`VERSION_NOT_FOUND: Version v${targetVersion} does not exist for licence ${licence.licence_number}.`);
  }

  const rel = params.type === 'official' ? v.signed_pdf_relpath : v.print_pdf_relpath;
  const sha = params.type === 'official' ? v.signed_pdf_sha256 : v.print_pdf_sha256;
  const len = params.type === 'official' ? v.signed_pdf_bytes : v.print_pdf_bytes;

  let bytes: Buffer;
  try {
    bytes = readStoredLicencePdf(rel, sha, len);
  } catch (err) {
    const code = failureCode(err);
    try {
      appendAuditEvent({
        licenceId: licence.licence_id,
        licenceNumber: licence.licence_number,
        registrationRef: licence.registration_ref,
        eventType: 'DOWNLOAD_INTEGRITY_FAILURE',
        actorIdentity: actorIdent(params.actor),
        actorRole: params.actor.role,
        metadata: { variant: params.type, versionNumber: targetVersion, reasonCode: code, expectedSha256: sha },
      });
    } catch (auditErr) {
      console.error('[licence] failed to record integrity failure:', failureCode(auditErr));
    }
    throw err;
  }

  if (params.recordAuditDownload !== false) {
    appendAuditEvent({
      licenceId: licence.licence_id,
      licenceNumber: licence.licence_number,
      registrationRef: licence.registration_ref,
      eventType: 'LICENCE_DOWNLOADED',
      actorIdentity: actorIdent(params.actor),
      actorRole: params.actor.role,
      metadata: { variant: params.type, versionNumber: targetVersion, sha256: sha },
    });
  }
  const suffix = params.type === 'official' ? 'OFFICIAL' : 'PRINT_READY_300DPI';
  return {
    bytes,
    filename: `${licence.licence_number}_v${targetVersion}_${suffix}.pdf`,
    sha256: sha,
    versionNumber: targetVersion,
  };
}

/* ------------------------------------------------------------------------------------ */
/* Public QR & SHA-256 PDF Verification (Zero Owner PII, No Digital Signature Claims)    */
/* ------------------------------------------------------------------------------------ */

export function verifyLicenceByToken(token: string): PublicVerificationResponse {
  const db = getDb();
  const versionRow = db
    .prepare('SELECT * FROM licence_versions WHERE verification_token = ?')
    .get(token.trim()) as unknown as LicenceVersionRow | undefined;
  if (!versionRow) {
    return {
      found: false,
      authentic: false,
      warning: 'Unknown or invalid verification token. No official licence record was found.',
    };
  }
  const licence = db
    .prepare('SELECT * FROM licences WHERE licence_id = ?')
    .get(versionRow.licence_id) as unknown as LicenceRow | undefined;
  if (!licence) {
    return { found: false, authentic: false, warning: 'Licence record could not be resolved.' };
  }

  const pet = JSON.parse(versionRow.pet_snapshot_json) as LicencePetSnapshot;
  const effectiveStatus = computeEffectiveStatus(licence.status, licence.expires_at);
  const isSuperseded = versionRow.version_number < licence.current_version;
  const auditCheck = verifyAuditChain(licence.licence_id);

  let warning: string | undefined;
  if (effectiveStatus === 'REVOKED') {
    warning = 'This licence has been REVOKED by the Municipal Corporation and is no longer valid.';
  } else if (effectiveStatus === 'SUSPENDED') {
    warning = 'This licence is currently SUSPENDED by the Municipal Corporation.';
  } else if (effectiveStatus === 'EXPIRED') {
    warning = 'This licence has EXPIRED and requires annual renewal.';
  } else if (isSuperseded) {
    warning = `This QR belongs to a previous version (v${versionRow.version_number}). The latest official version is v${licence.current_version}.`;
  }

  return {
    found: true,
    authentic: effectiveStatus === 'ACTIVE' && !isSuperseded && auditCheck.valid,
    licenceNumber: licence.licence_number,
    petName: pet.petName,
    petSpecies: pet.species,
    issuingCorporation: licence.issuing_corporation,
    issuingDepartment: licence.issuing_department,
    approvedByName: versionRow.approved_by_name,
    approvedByDesignation: versionRow.approved_by_designation,
    approvalDate: versionRow.signed_at,
    approvalReference: versionRow.approval_reference,
    issueDate: versionRow.issued_at_snapshot,
    expiryDate: licence.expires_at,
    currentStatus: effectiveStatus,
    documentVersion: versionRow.version_number,
    latestVersion: licence.current_version,
    isSupersededVersion: isSuperseded,
    issuanceModel: versionRow.issuance_model ?? 'OFFICER_APPROVAL',
    warning,
  };
}

/**
 * Compares the uploaded PDF's exact SHA-256 hash against the authoritative stored original PDFs.
 * Does NOT claim cryptographic digital-signature validity.
 */
export function verifyUploadedLicencePdf(pdfBuffer: Buffer): UploadedPdfVerificationResponse {
  const uploadedPdfSha256 = computeSha256Hex(pdfBuffer);
  const db = getDb();

  let matchedVariant: 'official' | 'print-ready' = 'official';
  let matchedVersion = db
    .prepare('SELECT * FROM licence_versions WHERE signed_pdf_sha256 = ?')
    .get(uploadedPdfSha256) as unknown as LicenceVersionRow | undefined;

  if (!matchedVersion) {
    matchedVersion = db
      .prepare('SELECT * FROM licence_versions WHERE print_pdf_sha256 = ?')
      .get(uploadedPdfSha256) as unknown as LicenceVersionRow | undefined;
    if (matchedVersion) matchedVariant = 'print-ready';
  }

  if (!matchedVersion) {
    return {
      uploadedPdfSha256,
      exactOriginalMatch: false,
      verdict: 'PDF_MISMATCH_OR_UNRECOGNIZED',
      summary:
        'PDF does not match any original licence stored in the Municipal Corporation register. The file may have been altered or was not issued by this authority.',
    };
  }

  const licence = db
    .prepare('SELECT * FROM licences WHERE licence_id = ?')
    .get(matchedVersion.licence_id) as unknown as LicenceRow;
  const pet = JSON.parse(matchedVersion.pet_snapshot_json) as LicencePetSnapshot;
  const effectiveStatus = computeEffectiveStatus(licence.status, licence.expires_at);
  const isSuperseded = matchedVersion.version_number < licence.current_version;
  const model = matchedVersion.issuance_model ?? 'OFFICER_APPROVAL';

  const matchedLicence = {
    licenceNumber: licence.licence_number,
    petName: pet.petName,
    petSpecies: pet.species,
    issuingCorporation: licence.issuing_corporation,
    approvedByName: matchedVersion.approved_by_name,
    approvedByDesignation: matchedVersion.approved_by_designation,
    approvalDate: matchedVersion.signed_at,
    issueDate: matchedVersion.issued_at_snapshot,
    expiryDate: licence.expires_at,
    currentStatus: effectiveStatus,
    documentVersion: matchedVersion.version_number,
    latestVersion: licence.current_version,
    isSupersededVersion: isSuperseded,
  };

  if (effectiveStatus === 'ACTIVE' && !isSuperseded) {
    return {
      uploadedPdfSha256,
      exactOriginalMatch: true,
      matchedVariant,
      issuanceModel: model,
      matchedLicence,
      verdict: 'EXACT_ORIGINAL_MATCH_ACTIVE',
      summary: `Exact original PDF match for active licence ${licence.licence_number} (v${matchedVersion.version_number}), approved by ${matchedVersion.approved_by_name} (${matchedVersion.approved_by_designation}).`,
    };
  }

  return {
    uploadedPdfSha256,
    exactOriginalMatch: true,
    matchedVariant,
    issuanceModel: model,
    matchedLicence,
    verdict: 'EXACT_ORIGINAL_MATCH_INACTIVE',
    summary: `This file matches the original stored PDF for licence ${licence.licence_number}, but the licence is currently ${effectiveStatus}${
      isSuperseded ? ` (and version v${matchedVersion.version_number} is superseded by v${licence.current_version})` : ''
    }.`,
  };
}

/* ------------------------------------------------------------------------------------ */
/* Recovery & storage integrity                                                          */
/* ------------------------------------------------------------------------------------ */

export function recoverInterruptedIssuances(): {
  staleRequests: number;
  quarantined: string[];
  stagingRemoved: number;
} {
  const db = getDb();
  const cutoff = new Date(Date.now() - LICENCE_CONFIG.issuanceStaleMs).toISOString();
  const stale = db
    .prepare("SELECT * FROM issuance_requests WHERE state = 'RESERVED' AND updated_at < ?")
    .all(cutoff) as unknown as IssuanceRequestRow[];
  for (const r of stale) {
    markRequest(r.request_id, 'FAILED', 'STALE_INTERRUPTED');
    appendAuditEvent({
      licenceId: r.licence_id,
      licenceNumber: r.licence_number,
      registrationRef: r.registration_ref,
      eventType: 'ISSUANCE_RECOVERED',
      actorIdentity: 'system:startup-recovery',
      actorRole: 'Service',
      metadata: {
        requestId: r.request_id,
        action: r.action,
        targetVersion: r.target_version,
        outcome: 'MARKED_FAILED',
      },
    });
  }

  const rows = db
    .prepare('SELECT signed_pdf_relpath, print_pdf_relpath FROM licence_versions')
    .all() as Array<{ signed_pdf_relpath: string; print_pdf_relpath: string }>;
  const referenced = new Set<string>();
  for (const r of rows) {
    referenced.add(r.signed_pdf_relpath);
    referenced.add(r.print_pdf_relpath);
  }
  const { orphans, stagingLeftovers } = scanObjectStore(referenced);
  const quarantined: string[] = [];
  for (const rel of orphans) {
    const moved = quarantineStoredFile(rel, 'orphaned: no committed licence version references this file');
    if (moved) {
      quarantined.push(moved);
      appendAuditEvent({
        licenceId: SYSTEM_AUDIT_ID,
        licenceNumber: SYSTEM_AUDIT_ID,
        registrationRef: SYSTEM_AUDIT_ID,
        eventType: 'ARTIFACT_QUARANTINED',
        actorIdentity: 'system:startup-recovery',
        actorRole: 'Service',
        metadata: { reason: 'ORPHANED_ARTIFACT', original: rel, quarantinedAs: moved },
      });
    }
  }
  let stagingRemoved = 0;
  for (const f of stagingLeftovers) {
    try {
      fs.unlinkSync(f);
      stagingRemoved += 1;
    } catch {
      // ignore
    }
  }
  return { staleRequests: stale.length, quarantined, stagingRemoved };
}

export function verifyStoredDocumentIntegrity(): {
  checked: number;
  failures: Array<{ licenceNumber: string; versionNumber: number; variant: string; reason: string }>;
} {
  const rows = getDb().prepare('SELECT * FROM licence_versions').all() as unknown as LicenceVersionRow[];
  const failures: Array<{ licenceNumber: string; versionNumber: number; variant: string; reason: string }> = [];
  let checked = 0;
  for (const v of rows) {
    for (const [variant, rel, sha, len] of [
      ['official', v.signed_pdf_relpath, v.signed_pdf_sha256, v.signed_pdf_bytes],
      ['print', v.print_pdf_relpath, v.print_pdf_sha256, v.print_pdf_bytes],
    ] as const) {
      checked += 1;
      try {
        readStoredLicencePdf(rel, sha, len);
      } catch (err) {
        failures.push({
          licenceNumber: v.licence_number,
          versionNumber: v.version_number,
          variant,
          reason: failureCode(err),
        });
      }
    }
  }
  return { checked, failures };
}

export function getSecurityStatus(): {
  issuanceModel: 'OFFICER_APPROVAL';
  audit: { ok: boolean; events: number; summary: string[] };
  storage: { checked: number; failures: number };
} {
  const audit = verifyAuditIntegrity();
  const storage = verifyStoredDocumentIntegrity();
  return {
    issuanceModel: 'OFFICER_APPROVAL',
    audit: { ok: audit.ok, events: audit.database.events, summary: audit.summary },
    storage: { checked: storage.checked, failures: storage.failures.length },
  };
}
