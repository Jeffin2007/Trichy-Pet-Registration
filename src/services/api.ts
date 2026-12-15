import { DEFAULT_STREETS_BY_ZONE, WARDS_BY_ZONE } from '../data/tcmcData';
import type {
  AttachmentFile,
  PendingTransfer,
  PetApplication,
  PetLifecycleStatus,
  UserAccount,
  UserRole,
} from '../types';

function addOneYearIso(isoDate: string): string {
  const d = new Date(isoDate);
  d.setFullYear(d.getFullYear() + 1);
  return d.toISOString().slice(0, 10);
}

const STORAGE_KEYS = {
  USERS: 'trichy_pet_users_v2',
  PETS: 'trichy_pet_applications_v2',
  STREETS: 'trichy_custom_streets_v2',
  SESSION: 'trichy_pet_session_v2',
};

const SEED_USERS: UserAccount[] = [
  {
    id: 'usr-owner-1',
    role: 'Pet Owner',
    title: 'Mr',
    ownerName: 'Karthik Subramanian',
    mobileNumber: '9876543210',
    email: 'karthik.trichy@example.com',
    pin: '123456',
    address: {
      state: 'Tamilnadu / தமிழ்நாடு',
      zone: '4',
      wardNo: '56',
      streetName: 'Thillai Nagar 1st Cross Street',
      doorNo: '14B',
      localityBuildingName: 'Kaveri Enclave, Thillai Nagar',
      pinCode: '620018',
    },
    createdAt: '2026-11-15T09:30:00Z',
  },
  {
    id: 'usr-owner-2',
    role: 'Pet Owner',
    title: 'Mrs',
    ownerName: 'Priya Natarajan',
    mobileNumber: '9876543211',
    email: 'priya.srirangam@example.com',
    pin: '123456',
    address: {
      state: 'Tamilnadu / தமிழ்நாடு',
      zone: '1',
      wardNo: '5',
      streetName: 'Ammamandapam Road (Srirangam)',
      doorNo: '22A',
      localityBuildingName: 'Ranga Illam, Srirangam',
      pinCode: '620006',
    },
    createdAt: '2026-11-20T10:15:00Z',
  },
  {
    id: 'usr-official-1',
    role: 'Official',
    title: 'Mrs',
    ownerName: 'Dr. Meenakshi Sundaram (VO)',
    mobileNumber: '9000011111',
    email: 'vet.officer@trichycorp.example',
    pin: '111111',
    address: {
      state: 'Tamilnadu / தமிழ்நாடு',
      zone: '4',
      wardNo: '51',
      streetName: 'Cantonment Williams Road',
      doorNo: '58',
      localityBuildingName: 'Tiruchirappalli Public Health Office',
      pinCode: '620001',
    },
    createdAt: '2026-10-01T08:00:00Z',
  },
  {
    id: 'usr-admin-1',
    role: 'Admin',
    title: 'Mr',
    ownerName: 'Trichy Health Administrator',
    mobileNumber: '9999900000',
    email: 'admin@trichycorp.example',
    pin: '000000',
    address: {
      state: 'Tamilnadu / தமிழ்நாடு',
      zone: '4',
      wardNo: '51',
      streetName: 'Cantonment Williams Road',
      doorNo: '58',
      localityBuildingName: 'Tiruchirappalli Corporation HQ',
      pinCode: '620001',
    },
    createdAt: '2026-10-01T08:00:00Z',
  },
];

const SEED_PETS: PetApplication[] = [
  {
    id: 'pet-seed-1',
    referenceNo: 'TRICHY-2026-Z4-00418',
    ownerId: 'usr-owner-1',
    ownerName: 'Karthik Subramanian',
    ownerMobile: '9876543210',
    zone: '4',
    wardNo: '56',
    status: 'Approved',
    lifecycleStatus: 'Active',
    reviewNote: 'Rabies certificate & TNVC registration verified.',
    pendingTransfer: null,
    transferHistory: [],
    submittedAt: '2026-11-18T11:20:00Z',
    validUntil: '2027-11-18',
    renewalCount: 0,
    petName: 'Bruno',
    species: 'Dog',
    identificationMark: 'White diamond patch on chest',
    breed: 'Labrador Retriever',
    colour: 'Golden / Fawn',
    sex: 'Male',
    ageYears: '3',
    ageMonths: '4',
    isSterilized: 'Yes',
    isAdoptedFromStreet: 'No',
    isMicrochipped: 'Yes',
    microchipNumber: '900118004521893',
    isArvAdministered: 'Yes',
    arvDate: '2026-08-14',
    lastDewormingDate: '2026-10-20',
    otherVaccination: 'DHPPiL (9-in-1 / 7-in-1)',
    previousLicenseNo: 'TRICHY-2025-00192',
    govtDispensaryName: '',
    vetDoctorName: 'Dr. R. Aravindhan',
    vetDoctorMobile: '9840122334',
    vetCouncilNumber: 'TNVC-4821',
    addressProofType: 'Aadhaar Card',
    addressProofNumber: 'XXXX-XXXX-4829',
    attachments: {
      ownerPhoto: null,
      addressProof: null,
      petPhoto: null,
      rabiesCert: null,
      sterilizationCert: null,
    },
  },
];

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function saveJson<T>(key: string, value: T): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function ensureSeeded(): void {
  const existingUsers = loadJson<UserAccount[]>(STORAGE_KEYS.USERS, []);
  if (existingUsers.length === 0) {
    saveJson(STORAGE_KEYS.USERS, SEED_USERS);
  } else if (!existingUsers.some((u) => u.id === 'usr-owner-2')) {
    const priya = SEED_USERS.find((u) => u.id === 'usr-owner-2');
    if (priya) saveJson(STORAGE_KEYS.USERS, [...existingUsers, priya]);
  }
  if (!localStorage.getItem(STORAGE_KEYS.PETS)) {
    saveJson(STORAGE_KEYS.PETS, SEED_PETS);
  }
}

export function getSession(): UserAccount | null {
  ensureSeeded();
  return loadJson<UserAccount | null>(STORAGE_KEYS.SESSION, null);
}

export function clearSession(): void {
  localStorage.removeItem(STORAGE_KEYS.SESSION);
}

export function checkLogin(
  usertype: UserRole,
  mobileNumber: string,
  pin: string,
): { ok: true; user: UserAccount } | { ok: false; error: string } {
  ensureSeeded();
  const users = loadJson<UserAccount[]>(STORAGE_KEYS.USERS, SEED_USERS);
  const found = users.find(
    (u) => u.role === usertype && u.mobileNumber === mobileNumber && u.pin === pin,
  );
  if (!found) {
    return {
      ok: false,
      error: 'Invalid User Role, Mobile Number, or 6-digit PIN. Please check and try again.',
    };
  }
  saveJson(STORAGE_KEYS.SESSION, found);
  return { ok: true, user: found };
}

export function checkDuplicateMobile(mobileNumber: string): boolean {
  ensureSeeded();
  const users = loadJson<UserAccount[]>(STORAGE_KEYS.USERS, SEED_USERS);
  return users.some((u) => u.mobileNumber === mobileNumber);
}

export function checkDuplicateEmail(email: string): boolean {
  ensureSeeded();
  const users = loadJson<UserAccount[]>(STORAGE_KEYS.USERS, SEED_USERS);
  return users.some((u) => u.email.toLowerCase() === email.trim().toLowerCase());
}

export function getWards(zone: string): string[] {
  return WARDS_BY_ZONE[zone] ?? [];
}

export function getStreets(zone: string, wardNo: string): string[] {
  const base = DEFAULT_STREETS_BY_ZONE[zone] ?? [];
  const customMap = loadJson<Record<string, string[]>>(STORAGE_KEYS.STREETS, {});
  const custom = customMap[`${zone}:${wardNo}`] ?? [];
  return Array.from(new Set([...base, ...custom]));
}

export function saveStreetName(zone: string, wardNo: string, streetName: string): string[] {
  const trimmed = streetName.trim();
  if (!trimmed) return getStreets(zone, wardNo);
  const customMap = loadJson<Record<string, string[]>>(STORAGE_KEYS.STREETS, {});
  const key = `${zone}:${wardNo}`;
  const list = customMap[key] ?? [];
  if (!list.includes(trimmed)) {
    customMap[key] = [...list, trimmed];
    saveJson(STORAGE_KEYS.STREETS, customMap);
  }
  return getStreets(zone, wardNo);
}

export function registerPetOwner(
  payload: Omit<UserAccount, 'id' | 'role' | 'createdAt'>,
): { ok: true; user: UserAccount } | { ok: false; error: string } {
  ensureSeeded();
  if (checkDuplicateMobile(payload.mobileNumber)) {
    return { ok: false, error: 'This mobile number is already registered.' };
  }
  if (checkDuplicateEmail(payload.email)) {
    return { ok: false, error: 'This email address is already registered.' };
  }
  const users = loadJson<UserAccount[]>(STORAGE_KEYS.USERS, SEED_USERS);
  const newUser: UserAccount = {
    ...payload,
    id: `usr-${Date.now()}`,
    role: 'Pet Owner',
    createdAt: new Date().toISOString(),
  };
  saveJson(STORAGE_KEYS.USERS, [...users, newUser]);
  return { ok: true, user: newUser };
}

export function verifyAndResetPin(
  mobileNumber: string,
  email: string,
  newPin?: string,
): { ok: true; message: string } | { ok: false; error: string } {
  ensureSeeded();
  const users = loadJson<UserAccount[]>(STORAGE_KEYS.USERS, SEED_USERS);
  const idx = users.findIndex(
    (u) => u.mobileNumber === mobileNumber && u.email.toLowerCase() === email.trim().toLowerCase(),
  );
  if (idx === -1) {
    return {
      ok: false,
      error: 'No account matched that Mobile Number and Email combination.',
    };
  }
  if (newPin) {
    users[idx] = { ...users[idx], pin: newPin };
    saveJson(STORAGE_KEYS.USERS, users);
    return { ok: true, message: 'Your 6-digit login PIN has been updated. You can now sign in.' };
  }
  return { ok: true, message: 'Account verified. Enter your new 6-digit PIN below.' };
}

function normalizePet(p: PetApplication): PetApplication {
  const submitted = p.submittedAt || new Date().toISOString();
  const safeLifecycle: PetLifecycleStatus =
    p.lifecycleStatus === 'Lost' || p.lifecycleStatus === 'Deceased' ? p.lifecycleStatus : 'Active';
  return {
    ...p,
    lifecycleStatus: safeLifecycle,
    pendingTransfer: p.pendingTransfer ?? null,
    transferHistory: Array.isArray(p.transferHistory) ? p.transferHistory : [],
    validUntil: p.validUntil ?? addOneYearIso(submitted),
    renewalCount: p.renewalCount ?? 0,
    isMicrochipped: p.isMicrochipped ?? 'No',
    microchipNumber: p.microchipNumber ?? '',
    attachments: {
      ownerPhoto: p.attachments?.ownerPhoto ?? null,
      addressProof: p.attachments?.addressProof ?? null,
      petPhoto: p.attachments?.petPhoto ?? null,
      rabiesCert: p.attachments?.rabiesCert ?? null,
      sterilizationCert: p.attachments?.sterilizationCert ?? null,
    },
  };
}

export function getPetApplications(user: UserAccount): PetApplication[] {
  ensureSeeded();
  const all = loadJson<PetApplication[]>(STORAGE_KEYS.PETS, SEED_PETS).map(normalizePet);
  if (user.role === 'Pet Owner') {
    return all.filter((p) => p.ownerId === user.id);
  }
  if (user.role === 'Official') {
    return all.filter((p) => p.zone === user.address.zone);
  }
  return all;
}

export function getAllUsers(): UserAccount[] {
  ensureSeeded();
  return loadJson<UserAccount[]>(STORAGE_KEYS.USERS, SEED_USERS);
}

export function createOfficialAccount(payload: {
  title: 'Mr' | 'Mrs' | 'Miss';
  ownerName: string;
  mobileNumber: string;
  email: string;
  zone: string;
  wardNo: string;
  pin: string;
}): { ok: true; user: UserAccount } | { ok: false; error: string } {
  ensureSeeded();
  if (checkDuplicateMobile(payload.mobileNumber)) {
    return { ok: false, error: 'This mobile number is already registered.' };
  }
  if (checkDuplicateEmail(payload.email)) {
    return { ok: false, error: 'This email address is already registered.' };
  }
  const users = loadJson<UserAccount[]>(STORAGE_KEYS.USERS, SEED_USERS);
  const newOfficial: UserAccount = {
    id: `usr-official-${Date.now()}`,
    role: 'Official',
    title: payload.title,
    ownerName: payload.ownerName.trim(),
    mobileNumber: payload.mobileNumber,
    email: payload.email.trim(),
    pin: payload.pin,
    address: {
      state: 'Tamilnadu / தமிழ்நாடு',
      zone: payload.zone,
      wardNo: payload.wardNo,
      streetName: 'Corporation Veterinary Dispensary',
      doorNo: '1',
      localityBuildingName: `Zone ${payload.zone} Veterinary Office`,
      pinCode: '620001',
    },
    createdAt: new Date().toISOString(),
  };
  saveJson(STORAGE_KEYS.USERS, [...users, newOfficial]);
  return { ok: true, user: newOfficial };
}

export function isDuplicatePetForOwner(
  ownerId: string,
  petName: string,
  species: string,
  breed: string,
  excludePetId?: string,
): boolean {
  ensureSeeded();
  const all = loadJson<PetApplication[]>(STORAGE_KEYS.PETS, SEED_PETS);
  const norm = (s: string) => s.trim().toLowerCase();
  return all.some(
    (p) =>
      p.id !== excludePetId &&
      p.ownerId === ownerId &&
      norm(p.petName) === norm(petName) &&
      norm(p.species) === norm(species) &&
      norm(p.breed) === norm(breed),
  );
}

export type NewPetDraft = Omit<
  PetApplication,
  | 'id'
  | 'referenceNo'
  | 'ownerId'
  | 'ownerName'
  | 'ownerMobile'
  | 'ownerDetails'
  | 'zone'
  | 'wardNo'
  | 'status'
  | 'lifecycleStatus'
  | 'lifecycleNote'
  | 'pendingTransfer'
  | 'transferHistory'
  | 'submittedAt'
  | 'validUntil'
  | 'renewalCount'
>;

export function resubmitPetApplication(
  petId: string,
  owner: UserAccount,
  updatedDraft: NewPetDraft,
): { ok: true; pets: PetApplication[] } | { ok: false; error: string } {
  ensureSeeded();
  const all = loadJson<PetApplication[]>(STORAGE_KEYS.PETS, SEED_PETS).map(normalizePet);
  const existing = all.find((p) => p.id === petId);
  if (!existing) return { ok: false, error: 'Application not found.' };
  if (existing.ownerId !== owner.id) {
    return { ok: false, error: 'Only the registered pet owner can edit this application.' };
  }
  if (existing.status !== 'Action Needed') {
    return {
      ok: false,
      error: 'Only applications flagged as Action Needed can be edited and resubmitted.',
    };
  }
  if (existing.lifecycleStatus === 'Deceased') {
    return { ok: false, error: 'A deceased pet record is permanently closed.' };
  }
  if (
    isDuplicatePetForOwner(
      owner.id,
      updatedDraft.petName,
      updatedDraft.species,
      updatedDraft.breed,
      petId,
    )
  ) {
    return {
      ok: false,
      error: `Duplicate pet entry: "${updatedDraft.petName}" (${updatedDraft.species} - ${updatedDraft.breed}) is already registered under your account.`,
    };
  }

  const updated = all.map((p) =>
    p.id === petId
      ? {
          ...p,
          ...updatedDraft,
          status: 'Pending Verification' as const,
          reviewNote: 'Edited and resubmitted by citizen for veterinary verification.',
        }
      : p,
  );
  if (!saveJson(STORAGE_KEYS.PETS, updated)) {
    return { ok: false, error: 'Browser storage is full. Please upload smaller images or PDFs.' };
  }
  return { ok: true, pets: updated };
}

export function submitPetApplications(
  owner: UserAccount,
  stagedPets: NewPetDraft[],
): { ok: true; created: PetApplication[] } | { ok: false; error: string } {
  ensureSeeded();
  const existing = loadJson<PetApplication[]>(STORAGE_KEYS.PETS, SEED_PETS).map(normalizePet);
  const norm = (s: string) => s.trim().toLowerCase();
  const seenKeys = new Set(
    existing
      .filter((p) => p.ownerId === owner.id)
      .map((p) => `${norm(p.petName)}|${norm(p.species)}|${norm(p.breed)}`),
  );

  for (const pet of stagedPets) {
    const key = `${norm(pet.petName)}|${norm(pet.species)}|${norm(pet.breed)}`;
    if (seenKeys.has(key)) {
      return {
        ok: false,
        error: `Duplicate pet entry: "${pet.petName}" (${pet.species} - ${pet.breed}) is already registered under your account.`,
      };
    }
    seenKeys.add(key);
  }

  const nowIso = new Date().toISOString();
  const created: PetApplication[] = stagedPets.map((pet, idx) => {
    const seq = String(existing.length + idx + 419).padStart(5, '0');
    return {
      ...pet,
      id: `pet-${Date.now()}-${idx}`,
      referenceNo: `TRICHY-2026-Z${owner.address.zone}-${seq}`,
      ownerId: owner.id,
      ownerName: owner.ownerName,
      ownerMobile: owner.mobileNumber,
      zone: owner.address.zone,
      wardNo: owner.address.wardNo,
      status: 'Pending Verification',
      lifecycleStatus: 'Active',
      pendingTransfer: null,
      transferHistory: [],
      submittedAt: nowIso,
      validUntil: addOneYearIso(nowIso),
      renewalCount: 0,
    };
  });
  const next = [...created, ...existing];
  if (!saveJson(STORAGE_KEYS.PETS, next)) {
    return {
      ok: false,
      error:
        'Browser storage is full. Please upload smaller PDF/image files or clear old test data.',
    };
  }
  return { ok: true, created };
}

export function reviewPetApplication(
  petId: string,
  status: 'Approved' | 'Action Needed',
  reviewNote: string,
): PetApplication[] {
  ensureSeeded();
  const all = loadJson<PetApplication[]>(STORAGE_KEYS.PETS, SEED_PETS).map(normalizePet);
  const updated = all.map((p) => {
    if (p.id !== petId) return p;
    // A deceased pet record is permanently closed and cannot be approved
    if (status === 'Approved' && p.lifecycleStatus === 'Deceased') {
      return p;
    }
    return {
      ...p,
      status,
      reviewNote,
      ...(status === 'Approved' ? { validUntil: addOneYearIso(new Date().toISOString()) } : {}),
    };
  });
  saveJson(STORAGE_KEYS.PETS, updated);
  return updated;
}

export function renewPetLicense(
  petId: string,
  payload: {
    arvDate: string;
    vetDoctorName: string;
    vetCouncilNumber: string;
    rabiesCert: AttachmentFile | null;
  },
): PetApplication[] {
  ensureSeeded();
  const all = loadJson<PetApplication[]>(STORAGE_KEYS.PETS, SEED_PETS).map(normalizePet);
  const updated = all.map((p) => {
    if (p.id !== petId) return p;
    if (p.lifecycleStatus === 'Deceased') return p;
    if (p.status === 'Approved' && (p.lifecycleStatus !== 'Active' || p.pendingTransfer)) return p;
    const isResubmission = p.status === 'Action Needed';
    const nextRenewalCount = isResubmission ? (p.renewalCount ?? 0) : (p.renewalCount ?? 0) + 1;
    return {
      ...p,
      isArvAdministered: 'Yes' as const,
      arvDate: payload.arvDate,
      vetDoctorName: payload.vetDoctorName.trim() || p.vetDoctorName,
      vetCouncilNumber: payload.vetCouncilNumber.trim() || p.vetCouncilNumber,
      status: 'Pending Verification' as const,
      renewalCount: nextRenewalCount,
      reviewNote: isResubmission
        ? 'Corrected application & vaccination certificate resubmitted for veterinary verification.'
        : `Annual renewal #${nextRenewalCount} submitted for veterinary verification.`,
      attachments: {
        ...p.attachments,
        rabiesCert: payload.rabiesCert ?? p.attachments.rabiesCert,
      },
    };
  });
  saveJson(STORAGE_KEYS.PETS, updated);
  return updated;
}

export function updatePetLifecycle(
  petId: string,
  lifecycleStatus: PetLifecycleStatus,
  lifecycleNote: string,
): { ok: true; pets: PetApplication[]; pet: PetApplication } | { ok: false; error: string } {
  ensureSeeded();
  const all = loadJson<PetApplication[]>(STORAGE_KEYS.PETS, SEED_PETS).map(normalizePet);
  const target = all.find((p) => p.id === petId);
  if (!target) {
    return { ok: false, error: 'Pet record not found.' };
  }
  if (target.lifecycleStatus === 'Deceased') {
    return {
      ok: false,
      error: 'A pet marked as Deceased is permanently closed and cannot be reactivated.',
    };
  }
  const trimmedNote = lifecycleNote.trim();
  const shouldCancelTransfer =
    (lifecycleStatus === 'Deceased' || lifecycleStatus === 'Lost') && Boolean(target.pendingTransfer);
  let updatedTarget = target;
  const updated = all.map((p) => {
    if (p.id !== petId) return p;
    updatedTarget = {
      ...p,
      lifecycleStatus,
      lifecycleNote: trimmedNote,
      pendingTransfer: shouldCancelTransfer ? null : p.pendingTransfer,
      ...(shouldCancelTransfer
        ? {
            reviewNote: `Pending ownership transfer automatically cancelled because pet was marked ${lifecycleStatus}.`,
          }
        : {}),
    };
    return updatedTarget;
  });
  saveJson(STORAGE_KEYS.PETS, updated);
  return { ok: true, pets: updated, pet: updatedTarget };
}

export function findPetOwnerByMobile(mobileNumber: string): UserAccount | null {
  ensureSeeded();
  const users = loadJson<UserAccount[]>(STORAGE_KEYS.USERS, SEED_USERS);
  return users.find((u) => u.role === 'Pet Owner' && u.mobileNumber === mobileNumber) ?? null;
}

export function requestOwnershipTransfer(
  petId: string,
  currentOwner: UserAccount,
  toOwnerMobile: string,
  reason: string,
  nocDocument: AttachmentFile | null,
): { ok: true } | { ok: false; error: string } {
  ensureSeeded();
  const all = loadJson<PetApplication[]>(STORAGE_KEYS.PETS, SEED_PETS).map(normalizePet);
  const pet = all.find((p) => p.id === petId);
  if (!pet) return { ok: false, error: 'Pet record not found.' };
  if (pet.ownerId !== currentOwner.id) {
    return { ok: false, error: 'Only the current registered owner can initiate a transfer.' };
  }
  if (pet.status !== 'Approved') {
    return { ok: false, error: 'Only an approved license can be transferred.' };
  }
  if (pet.lifecycleStatus !== 'Active') {
    return {
      ok: false,
      error: `Cannot transfer a pet currently marked as "${pet.lifecycleStatus}".`,
    };
  }
  if (pet.pendingTransfer) {
    return { ok: false, error: 'An ownership transfer request is already pending verification.' };
  }
  if (toOwnerMobile === currentOwner.mobileNumber) {
    return { ok: false, error: 'You cannot transfer ownership to your own mobile number.' };
  }
  const recipient = findPetOwnerByMobile(toOwnerMobile);
  if (!recipient) {
    return {
      ok: false,
      error:
        'No registered Pet Owner account found with this mobile number. The new owner must register on the portal first.',
    };
  }
  if (isDuplicatePetForOwner(recipient.id, pet.petName, pet.species, pet.breed)) {
    return {
      ok: false,
      error: `${recipient.ownerName} already has a registered "${pet.petName}" (${pet.species} - ${pet.breed}).`,
    };
  }

  const pendingTransfer: PendingTransfer = {
    fromOwnerId: currentOwner.id,
    fromOwnerName: currentOwner.ownerName,
    fromOwnerMobile: currentOwner.mobileNumber,
    fromZone: currentOwner.address.zone,
    fromWardNo: currentOwner.address.wardNo,
    toOwnerId: recipient.id,
    toOwnerName: recipient.ownerName,
    toOwnerMobile: recipient.mobileNumber,
    toZone: recipient.address.zone,
    toWardNo: recipient.address.wardNo,
    reason: reason.trim(),
    requestedAt: new Date().toISOString(),
    nocDocument,
  };

  const updated = all.map((p) => (p.id === petId ? { ...p, pendingTransfer } : p));
  if (!saveJson(STORAGE_KEYS.PETS, updated)) {
    return { ok: false, error: 'Browser storage is full. Please upload a smaller NOC file.' };
  }
  return { ok: true };
}

export function resolveOwnershipTransfer(
  petId: string,
  approver: UserAccount,
  decision: 'approve' | 'reject',
  note?: string,
): PetApplication[] {
  ensureSeeded();
  const all = loadJson<PetApplication[]>(STORAGE_KEYS.PETS, SEED_PETS).map(normalizePet);
  const updated = all.map((p) => {
    if (p.id !== petId || !p.pendingTransfer) return p;
    const req = p.pendingTransfer;
    if (decision === 'reject') {
      return {
        ...p,
        pendingTransfer: null,
        reviewNote:
          note?.trim() ||
          `Ownership transfer to ${req.toOwnerName} rejected by ${approver.ownerName}.`,
      };
    }
    return {
      ...p,
      ownerId: req.toOwnerId,
      ownerName: req.toOwnerName,
      ownerMobile: req.toOwnerMobile,
      zone: req.toZone,
      wardNo: req.toWardNo,
      pendingTransfer: null,
      transferHistory: [
        ...p.transferHistory,
        {
          fromOwnerName: req.fromOwnerName,
          fromOwnerMobile: req.fromOwnerMobile,
          toOwnerName: req.toOwnerName,
          toOwnerMobile: req.toOwnerMobile,
          reason: req.reason,
          transferredAt: new Date().toISOString(),
          approvedBy: `${approver.ownerName} (${approver.role})`,
        },
      ],
      reviewNote:
        note?.trim() ||
        `Ownership officially transferred from ${req.fromOwnerName} to ${req.toOwnerName} (approved by ${approver.ownerName}).`,
    };
  });
  saveJson(STORAGE_KEYS.PETS, updated);
  return updated;
}

const GOV_SEAL_SALT = 'TRICHY-CORP-PUBLIC-HEALTH-FORM-II-2026';

export async function computeLicenseSignature(pet: PetApplication): Promise<string> {
  const payload = [
    GOV_SEAL_SALT,
    pet.referenceNo,
    pet.petName,
    pet.species,
    pet.ownerMobile,
    pet.vetCouncilNumber,
    pet.microchipNumber || 'NO-CHIP',
    pet.validUntil,
    pet.lifecycleStatus,
    pet.status,
  ].join('|');
  const encoded = new TextEncoder().encode(payload);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  const bytes = Array.from(new Uint8Array(digest));
  return bytes
    .slice(0, 8)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

export async function verifyLicenseRecord(
  referenceNo: string,
  sig: string,
): Promise<{ valid: boolean; pet: PetApplication | null; expectedSig?: string }> {
  ensureSeeded();
  const all = loadJson<PetApplication[]>(STORAGE_KEYS.PETS, SEED_PETS).map(normalizePet);
  const pet = all.find((p) => p.referenceNo === referenceNo) ?? null;
  if (!pet || pet.status !== 'Approved') {
    return { valid: false, pet };
  }
  const expectedSig = await computeLicenseSignature(pet);
  return {
    valid: expectedSig === sig.toUpperCase(),
    pet,
    expectedSig,
  };
}
