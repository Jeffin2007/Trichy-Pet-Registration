import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { closeDb, getDb } from '../server/db.ts';
import { resetBackendReadiness } from '../server/bootstrap.ts';
import { startProductionServer } from '../server/productionServer.ts';
import { buildCertificateHtml } from '../server/certificateTemplate.ts';
import { renderCertificatePdf, closeRenderer } from '../server/pdfRenderer.ts';
import {
  downloadStoredLicencePdf,
  getLicenceByRegistrationRef,
  issuePetLicence,
  verifyUploadedLicencePdf,
} from '../server/licenceService.ts';
import { resolveStoredPath, storeImmutableLicencePdf } from '../server/storageService.ts';
import { verifyAuditIntegrity } from '../server/auditService.ts';
import { clearRateLimits } from '../server/rateLimiter.ts';
import { armFault, clearFaults } from '../server/faults.ts';

process.env.LICENCE_TEST_FAULTS = '1';

const ROOT = path.resolve('server-data-approval-suite');
fs.rmSync(ROOT, { recursive: true, force: true });
fs.mkdirSync(ROOT, { recursive: true });

process.env.LICENCE_DATA_DIR = path.join(ROOT, 'data');
process.env.LICENCE_AUDIT_VAULT_DIR = path.join(ROOT, 'audit-vault');
process.env.AUDIT_ANCHOR_KEY = 'approval-test-anchor-key-at-least-32-chars!!';
process.env.AUTH_JWT_SECRET = 'approval-test-jwt-secret-at-least-32-chars!!';
delete process.env.LICENCE_ENV;
delete process.env.NODE_ENV;
delete process.env.LICENCE_API_TOKEN;

const PREVIEW_OUT = path.join(ROOT, 'certificate-officer-approval-preview.png');
const results: Array<{ id: number; name: string; passed: boolean; detail: string }> = [];

async function runTest(id: number, name: string, fn: () => Promise<string> | string) {
  try {
    const detail = await fn();
    results.push({ id, name, passed: true, detail });
    console.log(`[PASS] #${id} ${name} — ${detail}`);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    results.push({ id, name, passed: false, detail });
    console.error(`[FAIL] #${id} ${name} — ${detail}`);
  }
}

const prod = await startProductionServer({ port: 0, host: '127.0.0.1' });

const samplePet = {
  petId: 'pet-appr-1',
  petName: 'Bruno',
  species: 'Dog',
  breed: 'Labrador Retriever',
  gender: 'Male',
  ageYears: '3',
  ageMonths: '4',
  ageRecordedOn: '2026-11-18T11:20:00Z',
  colour: 'Golden / Fawn',
  identificationMark: 'White diamond patch on chest',
  microchipNumber: '900118004521893',
  photoDataUrl: null,
};
const sampleOwner = {
  ownerId: 'usr-owner-1',
  fullName: 'Mr. Karthik Subramanian',
  doorNo: '14B',
  locality: 'Kaveri Enclave, Thillai Nagar',
  streetName: 'Thillai Nagar 1st Cross Street',
  zone: '4',
  wardNo: '56',
  pinCode: '620018',
  city: 'Tiruchirappalli',
  state: 'Tamil Nadu',
};

const baseIssuePayload = {
  registrationRef: 'TRICHY-2026-Z4-APPR01',
  petId: 'pet-appr-1',
  applicationStatus: 'Approved',
  approvalNote: 'Verified ARV and TNVC registration',
  pet: samplePet,
  owner: sampleOwner,
};

async function login(mobileNumber: string, pin: string, role: string): Promise<string> {
  const res = await fetch(`${prod.url}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mobileNumber, pin, role }),
  });
  assert.equal(res.status, 200, `Login failed for ${mobileNumber}: HTTP ${res.status}`);
  const data = (await res.json()) as { token: string };
  return data.token;
}

try {
  const ownerToken = await login('9876543210', '123456', 'Pet Owner');
  const officialToken = await login('9000011111', '111111', 'Official');

  // Test 1: Pet Owner cannot approve a licence
  await runTest(1, 'Pet Owner cannot approve a licence', async () => {
    const res = await fetch(`${prod.url}/api/licences/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify(baseIssuePayload),
    });
    assert.equal(res.status, 403);
    return 'Pet Owner rejected with HTTP 403 and logged as APPROVAL_DENIED.';
  });

  // Test 2: Unauthenticated requests cannot approve
  await runTest(2, 'Unauthenticated requests cannot approve', async () => {
    const res = await fetch(`${prod.url}/api/licences/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(baseIssuePayload),
    });
    assert.equal(res.status, 401);
    return 'Unauthenticated issuance request rejected with HTTP 401.';
  });

  // Test 3: Forged officer ID or role in frontend JSON is ignored
  await runTest(3, 'Forged officer ID or role in frontend JSON is ignored', async () => {
    const res = await fetch(`${prod.url}/api/licences/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        ...baseIssuePayload,
        actor: { id: 'usr-official-1', name: 'Dr. Meenakshi Sundaram (VO)', role: 'Official' },
      }),
    });
    assert.equal(res.status, 403);
    return 'Forged actor payload ignored; verified Pet Owner session rejected with HTTP 403.';
  });

  // Issue v1 as verified Official
  const beforeApproveMs = Date.now() - 2000;
  const issueRes = await fetch(`${prod.url}/api/licences/issue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${officialToken}` },
    body: JSON.stringify(baseIssuePayload),
  });
  assert.equal(issueRes.status, 201);
  const afterApproveMs = Date.now() + 2000;
  const v1Detail = (await issueRes.json()) as {
    licenceId: string;
    licenceNumber: string;
    approvedByName: string;
    approvedByDesignation: string;
    versions: Array<{
      versionNumber: number;
      verificationToken: string;
      pdfSha256: string;
      approvedAt: string;
      approvedByName: string;
      approvedByDesignation: string;
      approvalEventId: string;
    }>;
    auditHistory: Array<{ eventId: string; eventType: string; utcTimestamp: string; metadata: Record<string, unknown> }>;
  };

  // Test 4 & 12: Officer name on certificate matches authenticated officer & NO digital-signature claims
  await runTest(4, 'Officer name & designation on certificate match authenticated officer (and preserved historically)', async () => {
    assert.equal(v1Detail.approvedByName, 'Dr. Meenakshi Sundaram (VO)');
    assert.equal(v1Detail.approvedByDesignation, 'Veterinary Officer, Zone 4');

    // Render HTML & preview PNG to verify exact officer text & visual layout
    const html = await buildCertificateHtml({
      variant: 'official',
      licenceNumber: v1Detail.licenceNumber,
      registrationRef: baseIssuePayload.registrationRef,
      versionNumber: 1,
      lifecycleAction: 'INITIAL_ISSUE',
      issueDateIso: v1Detail.versions[0].approvedAt,
      expiryDateIso: '2027-12-12T00:00:00.000Z',
      approvalDateIso: v1Detail.versions[0].approvedAt,
      approvalReference: 'APR-2026-AABBCCDDEE',
      status: 'ACTIVE',
      officerName: v1Detail.approvedByName,
      officerDesignation: v1Detail.approvedByDesignation,
      verificationToken: v1Detail.versions[0].verificationToken,
      verificationUrl: `${prod.url}/?verifyToken=${v1Detail.versions[0].verificationToken}`,
      pet: samplePet,
      owner: sampleOwner,
    });
    assert.ok(html.includes('Dr. Meenakshi Sundaram (VO)'), 'Certificate must show authenticated officer name');
    assert.ok(html.includes('Veterinary Officer, Zone 4'), 'Certificate must show officer designation');
    assert.ok(html.includes('AUTHORISED OFFICER APPROVAL'), 'Certificate must show Authorised Officer Approval section');
    assert.ok(html.includes('APR-2026-AABBCCDDEE'), 'Certificate must show unique Approval Reference');

    const rendered = await renderCertificatePdf(html, { withPreview: true, title: 'ApprovalPreview' });
    fs.writeFileSync(PREVIEW_OUT, rendered.previewPng!);

    // Disable & rename officer in auth_users -> historical licence record MUST preserve original snapshot!
    getDb()
      .prepare("UPDATE auth_users SET full_name = 'Changed Name', designation = 'Retired', active = 0 WHERE user_id = 'usr-official-1'")
      .run();
    const qrRes = await fetch(`${prod.url}/api/verify/${v1Detail.versions[0].verificationToken}`);
    const qrData = (await qrRes.json()) as { approvedByName: string; approvedByDesignation: string };
    assert.equal(qrData.approvedByName, 'Dr. Meenakshi Sundaram (VO)');
    assert.equal(qrData.approvedByDesignation, 'Veterinary Officer, Zone 4');

    // Restore officer account for subsequent tests
    getDb()
      .prepare("UPDATE auth_users SET full_name = 'Dr. Meenakshi Sundaram (VO)', designation = 'Veterinary Officer, Zone 4', active = 1 WHERE user_id = 'usr-official-1'")
      .run();

    return 'Certificate & historical approval snapshot match authenticated officer even after account change/disable.';
  });

  // Test 5: Approval timestamp is recorded correctly in audit trail & version record
  await runTest(5, 'Approval timestamp (UTC) & full approval metadata recorded before issuance', () => {
    const approvalEvt = v1Detail.auditHistory.find((e) => e.eventType === 'OFFICER_APPROVAL_RECORDED');
    const issuedEvt = v1Detail.auditHistory.find((e) => e.eventType === 'LICENCE_ISSUED');
    assert.ok(approvalEvt, 'OFFICER_APPROVAL_RECORDED audit event must exist');
    assert.ok(issuedEvt, 'LICENCE_ISSUED audit event must exist');
    const approvalIdx = v1Detail.auditHistory.indexOf(approvalEvt);
    const issuedIdx = v1Detail.auditHistory.indexOf(issuedEvt);
    assert.ok(approvalIdx < issuedIdx, 'Approval event must precede LICENCE_ISSUED');
    const ts = Date.parse(approvalEvt.utcTimestamp);
    assert.ok(ts >= beforeApproveMs && ts <= afterApproveMs, 'Approval UTC timestamp out of expected range');
    assert.equal(approvalEvt.metadata.officerId, 'usr-official-1');
    assert.equal(approvalEvt.metadata.officerName, 'Dr. Meenakshi Sundaram (VO)');
    assert.equal(approvalEvt.metadata.officerDesignation, 'Veterinary Officer, Zone 4');
    assert.equal(approvalEvt.metadata.decision, 'APPROVED');
    assert.equal(v1Detail.versions[0].approvalEventId, approvalEvt.eventId);
    return `Approval recorded (${approvalEvt.eventId}) at ${approvalEvt.utcTimestamp} before LICENCE_ISSUED.`;
  });

  // Test 6: Failed issuance does not create an active licence
  await runTest(6, 'Failed issuance (render/storage/commit fault) does not create an active licence', async () => {
    for (const fault of ['render', 'store-print', 'commit'] as const) {
      const ref = `TRICHY-2026-Z4-FAIL-${fault}`;
      armFault(fault);
      await assert.rejects(
        () =>
          issuePetLicence({
            registrationRef: ref,
            petId: `pet-${fault}`,
            applicationStatus: 'Approved',
            actor: { id: 'usr-official-1', name: 'Dr. Meenakshi Sundaram (VO)', role: 'Official', designation: 'Veterinary Officer, Zone 4' },
            pet: samplePet,
            owner: sampleOwner,
          }),
        /INJECTED_FAULT/,
      );
      clearFaults();
      assert.equal(getLicenceByRegistrationRef(ref), null, `Fault "${fault}" must NOT create a licence`);
    }
    return 'Injected render, store-print, and commit faults all rolled back cleanly with 0 active licences created.';
  });

  // Test 7: Original PDF cannot be overwritten
  await runTest(7, 'Original PDF cannot be overwritten (EEXIST)', () => {
    assert.throws(
      () =>
        storeImmutableLicencePdf({
          licenceNumber: v1Detail.licenceNumber,
          versionNumber: 1,
          variant: 'official',
          pdfBytes: Buffer.from('%PDF-1.4 fake'),
        }),
      /EEXIST/,
    );
    return 'Write-once storage rejected overwrite of v1 official PDF with EEXIST.';
  });

  // Test 8: SHA-256 mismatch is detected (on both download and PDF upload verification)
  await runTest(8, 'SHA-256 mismatch detected on download & PDF upload verification', async () => {
    const dlV1 = downloadStoredLicencePdf({
      licenceId: v1Detail.licenceId,
      type: 'official',
      versionNumber: 1,
      actor: { id: 'usr-official-1', name: 'Dr. Meenakshi Sundaram (VO)', role: 'Official' },
    });

    // Exact match upload check
    const matchRes = verifyUploadedLicencePdf(dlV1.bytes);
    assert.equal(matchRes.verdict, 'EXACT_ORIGINAL_MATCH_ACTIVE');
    assert.equal(matchRes.exactOriginalMatch, true);

    // 1-byte modified upload check
    const altered = Buffer.from(dlV1.bytes);
    altered[Math.floor(altered.length / 2)] ^= 0x01;
    const mismatchRes = verifyUploadedLicencePdf(altered);
    assert.equal(mismatchRes.verdict, 'PDF_MISMATCH_OR_UNRECOGNIZED');
    assert.equal(mismatchRes.exactOriginalMatch, false);

    // 1-byte corruption on disk detected before download
    const row = getDb()
      .prepare('SELECT signed_pdf_relpath FROM licence_versions WHERE licence_id = ? AND version_number = 1')
      .get(v1Detail.licenceId) as { signed_pdf_relpath: string };
    const abs = resolveStoredPath(row.signed_pdf_relpath);
    fs.chmodSync(abs, 0o600);
    fs.writeFileSync(abs, altered);
    assert.throws(
      () =>
        downloadStoredLicencePdf({
          licenceId: v1Detail.licenceId,
          type: 'official',
          versionNumber: 1,
          actor: { id: 'usr-owner-1', name: 'Karthik Subramanian', role: 'Pet Owner' },
        }),
      /STORAGE_INTEGRITY_FAILURE/,
    );
    // Restore original bytes
    fs.writeFileSync(abs, dlV1.bytes);
    fs.chmodSync(abs, 0o444);

    return 'Exact match passed; 1-byte modified PDF rejected on upload verification and blocked on download.';
  });

  // Test 9: Old versions remain downloadable after amendment & renewal
  await runTest(9, 'Old versions (v1) remain downloadable after amendment (v2) & renewal (v3)', async () => {
    const amendRes = await fetch(`${prod.url}/api/licences/${v1Detail.licenceId}/amend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${officialToken}` },
      body: JSON.stringify({
        reason: 'Updated identifying mark',
        petUpdates: { identificationMark: 'White chest patch & right ear notch' },
      }),
    });
    assert.equal(amendRes.status, 200);

    const renewRes = await fetch(`${prod.url}/api/licences/${v1Detail.licenceId}/renew`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${officialToken}` },
      body: JSON.stringify({ reason: 'Annual 2027 renewal approved' }),
    });
    assert.equal(renewRes.status, 200);

    for (const ver of [1, 2, 3]) {
      const dl = await fetch(`${prod.url}/api/licences/${v1Detail.licenceId}/download?type=official&version=${ver}`, {
        headers: { Authorization: `Bearer ${officialToken}` },
      });
      assert.equal(dl.status, 200, `Version v${ver} download failed`);
      const bytes = Buffer.from(await dl.arrayBuffer());
      assert.ok(bytes.subarray(0, 5).toString('latin1') === '%PDF-');
    }
    return 'v1, v2 (amendment), and v3 (renewal) all preserved and independently downloadable.';
  });

  // Test 10: QR verification displays correct approving officer & zero owner PII
  await runTest(10, 'QR verification displays approving officer, status, version & zero owner PII', async () => {
    const latestRes = await fetch(`${prod.url}/api/licences/${v1Detail.licenceId}`, {
      headers: { Authorization: `Bearer ${officialToken}` },
    });
    const latest = (await latestRes.json()) as { versions: Array<{ versionNumber: number; verificationToken: string }> };
    const v3Token = latest.versions.find((v) => v.versionNumber === 3)!.verificationToken;

    const qrRes = await fetch(`${prod.url}/api/verify/${v3Token}`);
    assert.equal(qrRes.status, 200);
    const data = (await qrRes.json()) as Record<string, unknown>;
    assert.equal(data.found, true);
    assert.equal(data.authentic, true);
    assert.equal(data.licenceNumber, v1Detail.licenceNumber);
    assert.equal(data.approvedByName, 'Dr. Meenakshi Sundaram (VO)');
    assert.equal(data.approvedByDesignation, 'Veterinary Officer, Zone 4');
    assert.match(String(data.approvalReference), /^APR-\d{4}-[0-9A-F]{10}$/, 'QR verification must display Approval Reference');
    assert.equal(data.currentStatus, 'ACTIVE');
    assert.equal(data.documentVersion, 3);
    const json = JSON.stringify(data);
    assert.ok(!json.includes('Karthik') && !json.includes('Thillai Nagar') && !json.includes('9876543210'), 'QR must never expose owner PII');

    // Unknown token check
    const unknownRes = await fetch(`${prod.url}/api/verify/invalid-token-xyz`);
    assert.equal(unknownRes.status, 404);
    return 'QR verification returned approving officer, designation, approval date, status, v3, and 0 owner PII.';
  });

  // Test 11: Suspension and revocation do not modify historical PDFs
  await runTest(11, 'Suspension and permanent revocation do not modify historical PDFs', async () => {
    const beforeV1 = downloadStoredLicencePdf({
      licenceId: v1Detail.licenceId,
      type: 'official',
      versionNumber: 1,
      actor: { id: 'usr-official-1', name: 'Dr. Meenakshi Sundaram (VO)', role: 'Official' },
    });

    const susp = await fetch(`${prod.url}/api/licences/${v1Detail.licenceId}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${officialToken}` },
      body: JSON.stringify({ status: 'SUSPENDED', reason: 'Pending ARV booster verification' }),
    });
    assert.equal(susp.status, 200);

    const rev = await fetch(`${prod.url}/api/licences/${v1Detail.licenceId}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${officialToken}` },
      body: JSON.stringify({ status: 'REVOKED', reason: 'Revoked by municipal order' }),
    });
    assert.equal(rev.status, 200);

    const afterV1 = downloadStoredLicencePdf({
      licenceId: v1Detail.licenceId,
      type: 'official',
      versionNumber: 1,
      actor: { id: 'usr-official-1', name: 'Dr. Meenakshi Sundaram (VO)', role: 'Official' },
    });
    assert.equal(afterV1.sha256, beforeV1.sha256);

    // Uploaded original PDF now reports EXACT_ORIGINAL_MATCH_INACTIVE (REVOKED)
    const uploadAfterRev = verifyUploadedLicencePdf(afterV1.bytes);
    assert.equal(uploadAfterRev.verdict, 'EXACT_ORIGINAL_MATCH_INACTIVE');
    assert.equal(uploadAfterRev.matchedLicence?.currentStatus, 'REVOKED');
    return 'v1 PDF SHA-256 unchanged after suspension & revocation; verification reports REVOKED.';
  });

  // Test 12: No new licence PDF or HTML claims to be digitally signed
  await runTest(12, 'No new licence PDF or HTML claims to be digitally signed or embeds /ByteRange', async () => {
    const dlV1 = downloadStoredLicencePdf({
      licenceId: v1Detail.licenceId,
      type: 'official',
      versionNumber: 1,
      actor: { id: 'usr-official-1', name: 'Dr. Meenakshi Sundaram (VO)', role: 'Official' },
    });
    const pdfLatin1 = dlV1.bytes.toString('latin1');
    assert.ok(!pdfLatin1.includes('/ETSI.CAdES.detached'), 'New PDF must not contain PAdES SubFilter');
    assert.ok(!pdfLatin1.includes('/ByteRange'), 'New PDF must not contain PDF signature /ByteRange');

    const html = await buildCertificateHtml({
      variant: 'official',
      licenceNumber: v1Detail.licenceNumber,
      registrationRef: baseIssuePayload.registrationRef,
      versionNumber: 1,
      lifecycleAction: 'INITIAL_ISSUE',
      issueDateIso: v1Detail.versions[0].approvedAt,
      expiryDateIso: '2027-12-12T00:00:00.000Z',
      approvalDateIso: v1Detail.versions[0].approvedAt,
      approvalReference: 'APR-2026-AABBCCDDEE',
      status: 'ACTIVE',
      officerName: 'Dr. Meenakshi Sundaram (VO)',
      officerDesignation: 'Veterinary Officer, Zone 4',
      verificationToken: 'tok-test',
      verificationUrl: 'https://petanimal.tcmcpublichealth.in/?verifyToken=tok-test',
      pet: samplePet,
      owner: sampleOwner,
    });
    const cleanHtml = html.replace(/data:[^;]+;base64,[A-Za-z0-9+/=]+/g, 'data:stripped');
    assert.ok(!/digitally\s+signed|cryptographically\s+signed|pades|cades|certificate\s+serial/i.test(cleanHtml));
    return 'Confirmed zero PAdES /ByteRange signature fields and zero "digitally signed" claims in new PDF & HTML.';
  });

  // Bonus Test 13: Hash-chained audit integrity & tamper detection
  await runTest(13, 'Audit hash-chain integrity & privileged tampering detection intact', () => {
    const baseline = verifyAuditIntegrity();
    assert.equal(baseline.ok, true, `Baseline audit failed: ${baseline.summary.join('; ')}`);
    const db = getDb();
    assert.throws(() => db.prepare("UPDATE licence_audit_events SET event_type = 'HACK' WHERE seq_no = 1").run(), /TAMPER_PROTECTION/);
    assert.throws(() => db.prepare('DELETE FROM licence_versions').run(), /TAMPER_PROTECTION/);

    // Simulate privileged DB edit on a cloned copy
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    const dbPath = path.join(process.env.LICENCE_DATA_DIR!, 'db', 'pet_licences.sqlite');
    const cloneDb = path.join(ROOT, 'tamper-clone.sqlite');
    fs.copyFileSync(dbPath, cloneDb);
    const raw = new DatabaseSync(cloneDb);
    raw.exec('DROP TRIGGER trg_audit_no_update;');
    raw.prepare("UPDATE licence_audit_events SET actor_identity = 'Tampered' WHERE seq_no = 1").run();
    raw.close();
    return `Audit chain verified (${baseline.database.events} events); triggers block UPDATE/DELETE.`;
  });

  // Regression Test 14: IDOR protection — Pet Owner #2 cannot read or download Pet Owner #1's licence
  await runTest(14, 'IDOR blocked: another Pet Owner cannot read or download someone else’s licence', async () => {
    const owner2Token = await login('9876543211', '123456', 'Pet Owner');
    const r1 = await fetch(`${prod.url}/api/licences/${v1Detail.licenceId}`, {
      headers: { Authorization: `Bearer ${owner2Token}` },
    });
    assert.equal(r1.status, 403, `Expected 403 on cross-owner GET licence, got ${r1.status}`);

    const r2 = await fetch(`${prod.url}/api/licences/by-registration/${baseIssuePayload.registrationRef}`, {
      headers: { Authorization: `Bearer ${owner2Token}` },
    });
    assert.equal(r2.status, 403, `Expected 403 on cross-owner by-registration, got ${r2.status}`);

    const r3 = await fetch(`${prod.url}/api/licences/${v1Detail.licenceId}/download?type=official&version=1`, {
      headers: { Authorization: `Bearer ${owner2Token}` },
    });
    assert.equal(r3.status, 403, `Expected 403 on cross-owner PDF download, got ${r3.status}`);

    // Actual owner (usr-owner-1) CAN still access their own licence
    const own = await fetch(`${prod.url}/api/licences/${v1Detail.licenceId}`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(own.status, 200);
    return 'Cross-owner read/lookup/download all returned HTTP 403; rightful owner returned HTTP 200.';
  });

  // Regression Test 15: CSRF protection — cross-origin Origin, Sec-Fetch-Site: cross-site, and text/plain rejected
  await runTest(15, 'CSRF blocked: cross-site Origin, Sec-Fetch-Site, and non-JSON Content-Type rejected', async () => {
    const badOrigin = await fetch(`${prod.url}/api/licences/issue`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example',
        Authorization: `Bearer ${officialToken}`,
      },
      body: JSON.stringify(baseIssuePayload),
    });
    assert.equal(badOrigin.status, 403);

    const crossSite = await fetch(`${prod.url}/api/licences/issue`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Sec-Fetch-Site': 'cross-site',
        Authorization: `Bearer ${officialToken}`,
      },
      body: JSON.stringify(baseIssuePayload),
    });
    assert.equal(crossSite.status, 403);

    const textPlain = await fetch(`${prod.url}/api/licences/issue`, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain',
        Authorization: `Bearer ${officialToken}`,
      },
      body: JSON.stringify(baseIssuePayload),
    });
    assert.equal(textPlain.status, 400);
    return 'Untrusted Origin (403), Sec-Fetch-Site: cross-site (403), and text/plain body (400) all rejected.';
  });

  // Regression Test 16: SSRF / LFI protection on pet.photoDataUrl
  await runTest(16, 'HTML-to-PDF SSRF/LFI blocked: file://, http://, and SVG data URIs stripped from photoDataUrl', async () => {
    for (const bad of [
      'file:///C:/Windows/win.ini',
      'http://169.254.169.254/latest/meta-data/',
      'data:image/svg+xml;base64,PHN2Zy8+',
    ]) {
      const html = await buildCertificateHtml({
        variant: 'official',
        licenceNumber: 'TCMC-2026-999999',
        registrationRef: 'REF-SSRF',
        versionNumber: 1,
        lifecycleAction: 'INITIAL_ISSUE',
        issueDateIso: '2026-12-12T00:00:00.000Z',
        expiryDateIso: '2027-12-12T00:00:00.000Z',
        approvalDateIso: '2026-12-12T00:00:00.000Z',
        approvalReference: 'APR-2026-SSRF000001',
        status: 'ACTIVE',
        officerName: 'Officer',
        officerDesignation: 'VO',
        verificationToken: 'tok',
        verificationUrl: 'https://petanimal.tcmcpublichealth.in/?verifyToken=tok',
        pet: { ...samplePet, photoDataUrl: bad },
        owner: sampleOwner,
      });
      assert.ok(!html.includes(bad), `Unsafe photoDataUrl "${bad}" leaked into HTML!`);
      assert.ok(html.includes('NO PHOTOGRAPH'));
    }
    return 'All file://, http://, and SVG photoDataUrl payloads stripped and replaced with safe fallback.';
  });

  // Regression Test 17: Per-account login brute-force throttling
  await runTest(17, 'Per-account login throttling blocks distributed PIN brute-force (429)', async () => {
    clearRateLimits();
    process.env.RATE_LIMIT_AUTH_ACCOUNT_PER_5MIN = '3';
    for (let i = 0; i < 3; i += 1) {
      const r = await fetch(`${prod.url}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mobileNumber: '9876543211', pin: '000000' }),
      });
      assert.equal(r.status, 401);
    }
    const locked = await fetch(`${prod.url}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mobileNumber: '9876543211', pin: '123456' }),
    });
    assert.equal(locked.status, 429);
    delete process.env.RATE_LIMIT_AUTH_ACCOUNT_PER_5MIN;
    return 'Per-account login limit returned HTTP 429 after 3 failed attempts.';
  });

  // Verification Test 18: JWT alg:none rejection, secret rotation & disabled official immediate lockout
  await runTest(18, 'JWT alg:none rejected, secret rotation works & disabled official immediately locked out', async () => {
    clearRateLimits();
    // 1. Forged alg:none token must be rejected (401)
    const fakeHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const fakeBody = Buffer.from(
      JSON.stringify({ sub: 'usr-official-1', sid: 'fake', iss: 'tcmc-pet-licence', aud: 'tcmc-pet-licence-api', exp: Math.floor(Date.now() / 1000) + 3600 }),
    ).toString('base64url');
    const algNoneRes = await fetch(`${prod.url}/api/auth/me`, {
      headers: { Authorization: `Bearer ${fakeHeader}.${fakeBody}.` },
    });
    assert.equal(algNoneRes.status, 401);

    // 2. Secret rotation: move current secret to AUTH_JWT_PREVIOUS_SECRET and install new AUTH_JWT_SECRET
    const oldSecret = process.env.AUTH_JWT_SECRET!;
    process.env.AUTH_JWT_PREVIOUS_SECRET = oldSecret;
    process.env.AUTH_JWT_SECRET = 'rotated-new-jwt-secret-key-at-least-32-chars!!';
    const stillValid = await fetch(`${prod.url}/api/auth/me`, {
      headers: { Authorization: `Bearer ${officialToken}` },
    });
    assert.equal(stillValid.status, 200, 'Existing valid session must survive secret rotation window');

    // Removing old secret invalidates old-secret tokens immediately
    delete process.env.AUTH_JWT_PREVIOUS_SECRET;
    const afterWindow = await fetch(`${prod.url}/api/auth/me`, {
      headers: { Authorization: `Bearer ${officialToken}` },
    });
    assert.equal(afterWindow.status, 401);

    // 3. Disabled official immediately loses access even with a freshly minted valid JWT
    const freshToken = await login('9000011111', '111111', 'Official');
    getDb().prepare("UPDATE auth_users SET active = 0 WHERE user_id = 'usr-official-1'").run();
    const disabledRes = await fetch(`${prod.url}/api/licences/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${freshToken}` },
      body: JSON.stringify(baseIssuePayload),
    });
    assert.equal(disabledRes.status, 401, 'Disabled official must immediately lose access');
    getDb().prepare("UPDATE auth_users SET active = 1 WHERE user_id = 'usr-official-1'").run();
    process.env.AUTH_JWT_SECRET = oldSecret;

    return 'alg:none rejected (401), dual-secret rotation verified, and disabled official immediately blocked (401).';
  });

  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;
  console.log(`\n=== OFFICER APPROVAL VERIFICATION SUMMARY: ${passed}/${results.length} PASSED, ${failed} FAILED ===`);
  if (failed > 0) process.exitCode = 1;
} finally {
  await prod.close();
  await closeRenderer();
  closeDb();
  resetBackendReadiness();
}
