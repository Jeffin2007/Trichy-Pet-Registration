import type { PetApplication, UserAccount } from '../types';
import { getAllUsers } from './api';

export type EffectiveLicenceStatus = 'ACTIVE' | 'SUSPENDED' | 'REVOKED' | 'EXPIRED';

export interface LicenceVersionInfo {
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

export interface LicenceAuditEventInfo {
  eventId: string;
  licenceId: string;
  licenceNumber: string;
  registrationRef: string;
  eventType: string;
  actorIdentity: string;
  actorRole: string;
  utcTimestamp: string;
  metadata: Record<string, unknown>;
  prevEventHash: string;
  currentEventHash: string;
}

export interface LicenceDetail {
  licenceId: string;
  licenceNumber: string;
  registrationRef: string;
  petId: string;
  currentVersion: number;
  storedStatus: 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
  effectiveStatus: EffectiveLicenceStatus;
  statusReason: string | null;
  issuedAt: string;
  expiresAt: string;
  issuingCorporation: string;
  issuingDepartment: string;
  approvedByName: string;
  approvedByDesignation: string;
  versions: LicenceVersionInfo[];
  auditHistory: LicenceAuditEventInfo[];
  auditChainIntegrity: {
    valid: boolean;
    checkedCount: number;
    latestEventHash: string;
    brokenAtEventId?: string;
    reason?: string;
  };
}

export interface PublicLicenceVerification {
  found: boolean;
  authentic: boolean;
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

export interface UploadedPdfVerification {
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

function buildSnapshotsFromPet(pet: PetApplication) {
  const ownerAccount = getAllUsers().find((u) => u.id === pet.ownerId);
  const fullName = ownerAccount
    ? `${ownerAccount.title}. ${ownerAccount.ownerName}`
    : pet.ownerName;

  return {
    pet: {
      petId: pet.id,
      petName: pet.petName,
      species: pet.species,
      breed: pet.breed,
      gender: pet.sex,
      ageYears: pet.ageYears,
      ageMonths: pet.ageMonths,
      ageRecordedOn: pet.submittedAt,
      colour: pet.colour,
      identificationMark: pet.identificationMark || 'None recorded',
      microchipNumber:
        pet.isMicrochipped === 'Yes' && pet.microchipNumber ? pet.microchipNumber : null,
      photoDataUrl:
        pet.attachments.petPhoto && pet.attachments.petPhoto.type.startsWith('image/')
          ? pet.attachments.petPhoto.dataUrl
          : null,
    },
    owner: {
      ownerId: pet.ownerId,
      fullName,
      doorNo: ownerAccount?.address.doorNo || '',
      locality: ownerAccount?.address.localityBuildingName || '',
      streetName: ownerAccount?.address.streetName || '',
      zone: ownerAccount?.address.zone || pet.zone,
      wardNo: ownerAccount?.address.wardNo || pet.wardNo,
      pinCode: ownerAccount?.address.pinCode || '620001',
      city: 'Tiruchirappalli',
      state: 'Tamil Nadu',
    },
  };
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed with HTTP ${res.status}`);
  }
  return data;
}

export async function loginBackendSession(params: {
  mobileNumber: string;
  pin: string;
  role: string;
}): Promise<boolean> {
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function logoutBackendSession(): Promise<void> {
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
    });
  } catch {
    // ignore network error on logout
  }
}

export async function fetchLicenceByRegistrationRef(
  registrationRef: string,
): Promise<LicenceDetail | null> {
  const res = await fetch(
    `/api/licences/by-registration/${encodeURIComponent(registrationRef)}`,
    { credentials: 'same-origin' },
  );
  if (res.status === 404) return null;
  return parseJsonOrThrow<LicenceDetail>(res);
}

export async function issueOfficialLicence(params: {
  pet: PetApplication;
  actor: UserAccount;
  approvalNote?: string;
}): Promise<LicenceDetail> {
  void params.actor; // Actor identity & role are derived strictly from the verified backend session
  const snapshots = buildSnapshotsFromPet(params.pet);
  const res = await fetch('/api/licences/issue', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      registrationRef: params.pet.referenceNo,
      petId: params.pet.id,
      applicationStatus: params.pet.status,
      expiryDateIso: params.pet.validUntil
        ? `${params.pet.validUntil}T23:59:59Z`
        : undefined,
      approvalNote: params.approvalNote || params.pet.reviewNote,
      pet: snapshots.pet,
      owner: snapshots.owner,
    }),
  });
  return parseJsonOrThrow<LicenceDetail>(res);
}

export async function amendOfficialLicence(params: {
  licenceId: string;
  actor: UserAccount;
  reason: string;
  petUpdates?: Record<string, unknown>;
  ownerUpdates?: Record<string, unknown>;
}): Promise<LicenceDetail> {
  void params.actor;
  const res = await fetch(`/api/licences/${encodeURIComponent(params.licenceId)}/amend`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      reason: params.reason,
      petUpdates: params.petUpdates,
      ownerUpdates: params.ownerUpdates,
    }),
  });
  return parseJsonOrThrow<LicenceDetail>(res);
}

export async function renewOfficialLicence(params: {
  licenceId: string;
  actor: UserAccount;
  reason: string;
  newExpiryDateIso?: string;
}): Promise<LicenceDetail> {
  void params.actor;
  const res = await fetch(`/api/licences/${encodeURIComponent(params.licenceId)}/renew`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      reason: params.reason,
      newExpiryDateIso: params.newExpiryDateIso,
    }),
  });
  return parseJsonOrThrow<LicenceDetail>(res);
}

export async function updateOfficialLicenceStatus(params: {
  licenceId: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
  reason: string;
  actor: UserAccount;
}): Promise<LicenceDetail> {
  void params.actor;
  const res = await fetch(`/api/licences/${encodeURIComponent(params.licenceId)}/status`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      status: params.status,
      reason: params.reason,
    }),
  });
  return parseJsonOrThrow<LicenceDetail>(res);
}

export function getLicencePdfUrl(params: {
  licenceId: string;
  type: 'official' | 'print';
  version?: number;
  inline?: boolean;
  actor: UserAccount;
}): string {
  void params.actor; // Authenticated via HttpOnly session cookie
  const qs = new URLSearchParams({ type: params.type });
  if (params.version) qs.set('version', String(params.version));
  if (params.inline) qs.set('inline', '1');
  return `/api/licences/${encodeURIComponent(params.licenceId)}/download?${qs.toString()}`;
}

export async function verifyPublicLicenceToken(
  token: string,
): Promise<PublicLicenceVerification> {
  const res = await fetch(`/api/verify/${encodeURIComponent(token)}`);
  return (await res.json()) as PublicLicenceVerification;
}

export async function verifyUploadedPdfFile(file: File): Promise<UploadedPdfVerification> {
  const arrayBuffer = await file.arrayBuffer();
  const res = await fetch('/api/verify/pdf', {
    method: 'POST',
    headers: { 'Content-Type': 'application/pdf' },
    body: arrayBuffer,
  });
  return parseJsonOrThrow<UploadedPdfVerification>(res);
}
