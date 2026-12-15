import type {
  AttachmentFile,
  PetApplication,
  PetLifecycleStatus,
  UserAccount,
  UserRole,
} from '../types';
import type { NewPetDraft } from './api';

type ApiResult<T> =
  | { mode: 'php'; ok: true; data: T }
  | { mode: 'php'; ok: false; error: string }
  | { mode: 'fallback' };

async function callPhpJson<T>(url: string, init?: RequestInit): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, {
      credentials: 'same-origin',
      ...init,
      headers: {
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers ?? {}),
      },
    });
    const ct = res.headers.get('content-type') || '';
    // Local Node demo server only serves /api/auth, /api/licences, /api/verify and falls back to HTML for other /api/* paths
    if (!ct.includes('application/json')) {
      return { mode: 'fallback' };
    }
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) {
      return {
        mode: 'php',
        ok: false,
        error: data.error || `Request failed with HTTP ${res.status}`,
      };
    }
    return { mode: 'php', ok: true, data };
  } catch {
    return { mode: 'fallback' };
  }
}

export async function phpHealthCheck(): Promise<boolean> {
  const res = await callPhpJson<{ ok: boolean; backend?: string }>('/api/health');
  return res.mode === 'php' && res.ok && res.data.backend === 'php-pgsql';
}

export async function phpGetMe() {
  return callPhpJson<{ user: UserAccount }>('/api/auth/me');
}

export async function phpLogin(role: UserRole, mobileNumber: string, pin: string) {
  return callPhpJson<{ token: string; expiresAt: string; user: UserAccount }>(
    '/api/auth/login',
    {
      method: 'POST',
      body: JSON.stringify({ role, mobileNumber, pin }),
    },
  );
}

export async function phpRegisterOwner(payload: Omit<UserAccount, 'id' | 'role' | 'createdAt'>) {
  return callPhpJson<{ ok: true; user: UserAccount }>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function phpFindRecipient(mobile: string) {
  return callPhpJson<{
    found: boolean;
    recipient?: {
      id: string;
      title: string;
      ownerName: string;
      zone: string;
      wardNo: string;
    };
  }>(`/api/auth/recipient?mobile=${encodeURIComponent(mobile)}`);
}

export async function phpFetchPets() {
  return callPhpJson<{ pets: PetApplication[] }>('/api/pets');
}

export async function phpSubmitPetsBatch(pets: NewPetDraft[]) {
  return callPhpJson<{ ok: true; createdIds: string[] }>('/api/pets', {
    method: 'POST',
    body: JSON.stringify({ pets }),
  });
}

export async function phpResubmitPet(petId: string, pet: NewPetDraft) {
  return callPhpJson<{ ok: true }>(`/api/pets/${encodeURIComponent(petId)}/resubmit`, {
    method: 'POST',
    body: JSON.stringify({ pet }),
  });
}

export async function phpReviewPet(
  petId: string,
  status: 'Approved' | 'Action Needed',
  note: string,
) {
  return callPhpJson<{ ok: true; status: string; licence?: unknown }>(
    `/api/pets/${encodeURIComponent(petId)}/review`,
    {
      method: 'POST',
      body: JSON.stringify({ status, note }),
    },
  );
}

export async function phpRenewPet(
  petId: string,
  payload: {
    arvDate: string;
    vetDoctorName: string;
    vetCouncilNumber: string;
    rabiesCert: AttachmentFile | null;
  },
) {
  return callPhpJson<{ ok: true }>(`/api/pets/${encodeURIComponent(petId)}/renew`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function phpUpdateLifecycle(
  petId: string,
  lifecycleStatus: PetLifecycleStatus,
  lifecycleNote: string,
) {
  return callPhpJson<{ ok: true }>(`/api/pets/${encodeURIComponent(petId)}/lifecycle`, {
    method: 'POST',
    body: JSON.stringify({ lifecycleStatus, lifecycleNote }),
  });
}

export async function phpRequestTransfer(
  petId: string,
  toOwnerMobile: string,
  reason: string,
  nocDocument: AttachmentFile | null,
) {
  return callPhpJson<{ ok: true }>(`/api/pets/${encodeURIComponent(petId)}/transfer-request`, {
    method: 'POST',
    body: JSON.stringify({ toOwnerMobile, reason, nocDocument }),
  });
}

export async function phpResolveTransfer(
  petId: string,
  decision: 'approve' | 'reject',
  note?: string,
) {
  return callPhpJson<{ ok: true; decision: string }>(
    `/api/pets/${encodeURIComponent(petId)}/transfer-resolve`,
    {
      method: 'POST',
      body: JSON.stringify({ decision, note }),
    },
  );
}

export async function phpListUsers() {
  return callPhpJson<{ users: UserAccount[] }>('/api/admin/users');
}

export async function phpCreateOfficial(payload: {
  title: 'Mr' | 'Mrs' | 'Miss';
  ownerName: string;
  mobileNumber: string;
  email: string;
  zone: string;
  wardNo: string;
  pin: string;
}) {
  return callPhpJson<{ user: UserAccount }>('/api/admin/officials', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function phpListStreets(zone: string, wardNo: string) {
  return callPhpJson<{ streets: string[] }>(
    `/api/streets?zone=${encodeURIComponent(zone)}&wardNo=${encodeURIComponent(wardNo)}`,
  );
}
