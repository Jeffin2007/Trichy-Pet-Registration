import { useEffect, useState } from 'react';
import { AuthViews } from './components/AuthViews';
import { DashboardShell } from './components/DashboardShell';
import { SopModal } from './components/SopModal';
import { VerifyLicenseView } from './components/VerifyLicenseView';
import {
  clearSession,
  getAllUsers,
  getPetApplications,
  getSession,
  renewPetLicense,
  requestOwnershipTransfer,
  resolveOwnershipTransfer,
  resubmitPetApplication,
  reviewPetApplication,
  submitPetApplications,
  updatePetLifecycle,
} from './services/api';
import {
  amendOfficialLicence,
  fetchLicenceByRegistrationRef,
  issueOfficialLicence,
  loginBackendSession,
  logoutBackendSession,
  renewOfficialLicence,
  updateOfficialLicenceStatus,
} from './services/licenceApi';
import {
  phpFetchPets,
  phpGetMe,
  phpHealthCheck,
  phpRenewPet,
  phpRequestTransfer,
  phpResolveTransfer,
  phpResubmitPet,
  phpReviewPet,
  phpSubmitPetsBatch,
  phpUpdateLifecycle,
} from './services/phpApi';
import type {
  AttachmentFile,
  AuthView,
  DashboardTab,
  Language,
  PetApplication,
  PetLifecycleStatus,
  UserAccount,
} from './types';

export function App() {
  const [verifyParams, setVerifyParams] = useState<{
    token?: string;
    ref?: string;
    sig?: string;
  } | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get('verifyToken');
    if (token) return { token };
    const ref = params.get('verify');
    const sig = params.get('sig');
    return ref && sig ? { ref, sig } : null;
  });
  const [user, setUser] = useState<UserAccount | null>(() => getSession());
  const [isLiveBackend, setIsLiveBackend] = useState<boolean>(false);
  const [editingPet, setEditingPet] = useState<PetApplication | null>(null);
  const [authView, setAuthView] = useState<AuthView>('login');
  const [lang, setLang] = useState<Language>('en');
  const [sopOpen, setSopOpen] = useState(false);
  const getDefaultTab = (u: UserAccount | null): DashboardTab => {
    if (!u || u.role === 'Pet Owner') return 'pet-details';
    if (u.role === 'Official') return 'review-queue';
    return 'admin-overview';
  };

  const [activeTab, setActiveTab] = useState<DashboardTab>(() => getDefaultTab(getSession()));
  const [pets, setPets] = useState<PetApplication[]>(() => {
    const existing = getSession();
    return existing ? getPetApplications(existing) : [];
  });

  const refreshPets = async (activeUser: UserAccount, liveOverride?: boolean) => {
    const live = liveOverride ?? isLiveBackend;
    const remote = await phpFetchPets();
    if (remote.mode === 'php' && remote.ok) {
      setPets(remote.data.pets);
      return;
    }
    if (live) {
      // Never replace live PostgreSQL state with localStorage demo fixtures
      return;
    }
    setPets(getPetApplications(activeUser));
  };

  // Detect live PHP + PostgreSQL backend & restore verified HttpOnly session cookie on reload
  useEffect(() => {
    void (async () => {
      const live = await phpHealthCheck();
      setIsLiveBackend(live);
      if (live) {
        const me = await phpGetMe();
        if (me.mode === 'php' && me.ok) {
          const serverUser = me.data.user;
          setUser(serverUser);
          setActiveTab(getDefaultTab(serverUser));
          await refreshPets(serverUser, true);
        } else {
          clearSession();
          setUser(null);
          setPets([]);
        }
        return;
      }
      const existing = getSession();
      if (existing) {
        await loginBackendSession({
          mobileNumber: existing.mobileNumber,
          pin: existing.pin,
          role: existing.role,
        });
        await refreshPets(existing, false);
      }
    })();
  }, []);

  // Keep pet list synced across browser tabs (live PHP refreshes from server; demo mode syncs localStorage)
  useEffect(() => {
    if (!user) return;
    if (isLiveBackend) {
      const syncLive = () => {
        void refreshPets(user, true);
      };
      window.addEventListener('focus', syncLive);
      return () => {
        window.removeEventListener('focus', syncLive);
      };
    }
    const syncPets = () => setPets(getPetApplications(user));
    window.addEventListener('storage', syncPets);
    window.addEventListener('focus', syncPets);
    return () => {
      window.removeEventListener('storage', syncPets);
      window.removeEventListener('focus', syncPets);
    };
  }, [user, isLiveBackend]);

  const handleAuthenticated = async (loggedInUser: UserAccount) => {
    // In live PHP mode, phpLogin already established the verified HttpOnly session cookie.
    // Only call Node demo loginBackendSession when NOT on the live PHP backend.
    if (!isLiveBackend && loggedInUser.pin) {
      await loginBackendSession({
        mobileNumber: loggedInUser.mobileNumber,
        pin: loggedInUser.pin,
        role: loggedInUser.role,
      });
    }
    await refreshPets(loggedInUser);
    setActiveTab(getDefaultTab(loggedInUser));
    setUser(loggedInUser);
    window.scrollTo(0, 0);
  };

  const handleTabChange = (nextTab: DashboardTab) => {
    if (nextTab !== 'register-pet') {
      setEditingPet(null);
    }
    setActiveTab(nextTab);
    window.scrollTo(0, 0);
  };

  const handleLogout = () => {
    void logoutBackendSession();
    clearSession();
    setUser(null);
    setEditingPet(null);
    setPets([]);
    setAuthView('login');
    window.scrollTo(0, 0);
  };

  const handleStartEditPet = (pet: PetApplication) => {
    setEditingPet(pet);
    setActiveTab('register-pet');
    window.scrollTo(0, 0);
  };

  const handleCancelEditPet = () => {
    setEditingPet(null);
    setActiveTab('pet-details');
    window.scrollTo(0, 0);
  };

  const handleResubmitPet: NonNullable<Parameters<typeof DashboardShell>[0]['onResubmitPet']> =
    async (petId, updatedPet) => {
      if (!user) return { ok: false, error: 'Not signed in.' };
      const remote = await phpResubmitPet(petId, updatedPet);
      if (remote.mode === 'php') {
        if (!remote.ok) return { ok: false, error: remote.error };
        await refreshPets(user);
        setEditingPet(null);
        setActiveTab('pet-details');
        window.scrollTo(0, 0);
        return { ok: true };
      }
      if (isLiveBackend) {
        return { ok: false, error: 'Unable to reach the municipal server. Please retry.' };
      }
      const res = resubmitPetApplication(petId, user, updatedPet);
      if (!res.ok) return res;
      setPets(getPetApplications(user));
      setEditingPet(null);
      setActiveTab('pet-details');
      window.scrollTo(0, 0);
      return { ok: true };
    };

  const handleSubmitBatch: Parameters<typeof DashboardShell>[0]['onSubmitBatch'] = async (
    stagedPets,
  ) => {
    if (!user) return { ok: false, error: 'Not signed in.' };
    const remote = await phpSubmitPetsBatch(stagedPets);
    if (remote.mode === 'php') {
      if (!remote.ok) return { ok: false, error: remote.error };
      await refreshPets(user);
      setActiveTab('pet-details');
      window.scrollTo(0, 0);
      return { ok: true };
    }
    if (isLiveBackend) {
      return { ok: false, error: 'Unable to reach the municipal server. Please retry.' };
    }
    const res = submitPetApplications(user, stagedPets);
    if (!res.ok) return res;
    setPets(getPetApplications(user));
    setActiveTab('pet-details');
    window.scrollTo(0, 0);
    return { ok: true };
  };

  const handleReviewPet = async (
    petId: string,
    status: 'Approved' | 'Action Needed',
    note: string,
  ): Promise<{ ok: boolean; message?: string; error?: string }> => {
    if (!user) return { ok: false, error: 'Not signed in.' };
    const remote = await phpReviewPet(petId, status, note);
    if (remote.mode === 'php') {
      if (!remote.ok) return { ok: false, error: remote.error };
      await refreshPets(user);
      return {
        ok: true,
        message:
          status === 'Approved'
            ? 'Application approved and official licence issued in PostgreSQL.'
            : 'Application flagged as Action Needed. Citizen will see your remarks.',
      };
    }
    if (isLiveBackend) {
      return { ok: false, error: 'Unable to reach the municipal server. Please retry.' };
    }

    const allUpdated = reviewPetApplication(petId, status, note);
    setPets(getPetApplications(user));

    if (status === 'Approved' && (user.role === 'Official' || user.role === 'Admin')) {
      const approvedPet = allUpdated.find((p) => p.id === petId);
      if (approvedPet) {
        try {
          // Ensure backend session cookie is active before issuing
          await loginBackendSession({
            mobileNumber: user.mobileNumber,
            pin: user.pin,
            role: user.role,
          });
          const existing = await fetchLicenceByRegistrationRef(approvedPet.referenceNo);
          if (existing) {
            const renewed = await renewOfficialLicence({
              licenceId: existing.licenceId,
              actor: user,
              reason: note || 'Approved annual renewal',
              newExpiryDateIso: approvedPet.validUntil
                ? `${approvedPet.validUntil}T23:59:59Z`
                : undefined,
            });
            return {
              ok: true,
              message: `Approved "${approvedPet.petName}" and renewed official licence ${renewed.licenceNumber}.`,
            };
          } else {
            const issued = await issueOfficialLicence({
              pet: approvedPet,
              actor: user,
              approvalNote: note,
            });
            return {
              ok: true,
              message: `Approved "${approvedPet.petName}" and issued official licence ${issued.licenceNumber}.`,
            };
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Official PDF licence issuance failed.';
          console.error('[Licence Issuance Error]', err);
          return {
            ok: false,
            error: `Application marked Approved, but licence PDF issuance failed: ${msg}`,
          };
        }
      }
    }
    return {
      ok: true,
      message:
        status === 'Action Needed'
          ? 'Application flagged as Action Needed. Citizen will see your remarks.'
          : 'Application status updated.',
    };
  };

  const handleRenewPet = async (
    petId: string,
    payload: {
      arvDate: string;
      vetDoctorName: string;
      vetCouncilNumber: string;
      rabiesCert: AttachmentFile | null;
    },
  ) => {
    if (!user) return;
    const remote = await phpRenewPet(petId, payload);
    if (remote.mode === 'php') {
      if (remote.ok) await refreshPets(user);
      return;
    }
    renewPetLicense(petId, payload);
    setPets(getPetApplications(user));
  };

  const handleUpdateLifecycle = async (
    petId: string,
    lifecycleStatus: PetLifecycleStatus,
    lifecycleNote: string,
  ): Promise<{ ok: boolean; message?: string; error?: string }> => {
    if (!user) return { ok: false, error: 'Not signed in.' };
    const remote = await phpUpdateLifecycle(petId, lifecycleStatus, lifecycleNote);
    if (remote.mode === 'php') {
      if (!remote.ok) return { ok: false, error: remote.error };
      await refreshPets(user);
      return { ok: true, message: `Pet status updated to ${lifecycleStatus}.` };
    }
    if (isLiveBackend) {
      return { ok: false, error: 'Unable to reach the municipal server. Please retry.' };
    }
    const res = updatePetLifecycle(petId, lifecycleStatus, lifecycleNote);
    if (!res.ok) return { ok: false, error: res.error };
    setPets(getPetApplications(user));

    // When an authorised Official or Admin updates lifecycle on an approved pet,
    // immediately mirror the status to the authoritative backend licence & QR verification register.
    if (
      (user.role === 'Official' || user.role === 'Admin') &&
      res.pet.status === 'Approved'
    ) {
      try {
        await loginBackendSession({
          mobileNumber: user.mobileNumber,
          pin: user.pin,
          role: user.role,
        });
        const existing = await fetchLicenceByRegistrationRef(res.pet.referenceNo);
        if (existing && existing.storedStatus !== 'REVOKED') {
          const targetLicenceStatus =
            lifecycleStatus === 'Deceased'
              ? 'REVOKED'
              : lifecycleStatus === 'Lost'
                ? 'SUSPENDED'
                : 'ACTIVE';
          if (existing.storedStatus !== targetLicenceStatus) {
            await updateOfficialLicenceStatus({
              licenceId: existing.licenceId,
              status: targetLicenceStatus,
              reason:
                lifecycleNote.trim() ||
                (lifecycleStatus === 'Deceased'
                  ? 'Pet reported deceased — licence permanently revoked'
                  : lifecycleStatus === 'Lost'
                    ? 'Pet reported lost/missing — licence suspended'
                    : 'Pet recovered and marked active — licence reactivated'),
              actor: user,
            });
            return {
              ok: true,
              message:
                lifecycleStatus === 'Deceased'
                  ? `Marked "${res.pet.petName}" as Deceased and permanently revoked licence ${existing.licenceNumber}.`
                  : lifecycleStatus === 'Lost'
                    ? `Marked "${res.pet.petName}" as Lost and suspended licence ${existing.licenceNumber}.`
                    : `Marked "${res.pet.petName}" as Active and reactivated licence ${existing.licenceNumber}.`,
            };
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to sync official licence status.';
        console.error('[Lifecycle Licence Sync Error]', err);
        return {
          ok: false,
          error: `Pet status updated to ${lifecycleStatus}, but official licence sync failed: ${msg}`,
        };
      }
    }

    return {
      ok: true,
      message:
        lifecycleStatus === 'Deceased'
          ? `Pet "${res.pet.petName}" marked as Deceased. Record permanently closed.`
          : lifecycleStatus === 'Lost'
            ? `Pet "${res.pet.petName}" marked as Lost / Missing.`
            : `Pet "${res.pet.petName}" status updated to Active.`,
    };
  };

  const handleRequestTransfer = async (
    petId: string,
    toOwnerMobile: string,
    reason: string,
    nocDocument: AttachmentFile | null,
  ) => {
    if (!user) return { ok: false as const, error: 'Not signed in.' };
    const remote = await phpRequestTransfer(petId, toOwnerMobile, reason, nocDocument);
    if (remote.mode === 'php') {
      if (!remote.ok) return { ok: false as const, error: remote.error };
      await refreshPets(user);
      return { ok: true as const };
    }
    if (isLiveBackend) {
      return { ok: false as const, error: 'Unable to reach the municipal server. Please retry.' };
    }
    const res = requestOwnershipTransfer(petId, user, toOwnerMobile, reason, nocDocument);
    if (res.ok) setPets(getPetApplications(user));
    return res;
  };

  const handleResolveTransfer = async (
    petId: string,
    decision: 'approve' | 'reject',
    note?: string,
  ): Promise<{ ok: boolean; message?: string; error?: string }> => {
    if (!user) return { ok: false, error: 'Not signed in.' };
    const remote = await phpResolveTransfer(petId, decision, note);
    if (remote.mode === 'php') {
      if (!remote.ok) return { ok: false, error: remote.error };
      await refreshPets(user);
      return {
        ok: true,
        message:
          decision === 'approve'
            ? 'Ownership transfer approved and official licence amended.'
            : 'Ownership transfer request rejected.',
      };
    }
    if (isLiveBackend) {
      return { ok: false, error: 'Unable to reach the municipal server. Please retry.' };
    }
    const allUpdated = resolveOwnershipTransfer(petId, user, decision, note);
    setPets(getPetApplications(user));

    if (decision === 'approve' && (user.role === 'Official' || user.role === 'Admin')) {
      const transferredPet = allUpdated.find((p) => p.id === petId);
      if (transferredPet) {
        try {
          await loginBackendSession({
            mobileNumber: user.mobileNumber,
            pin: user.pin,
            role: user.role,
          });
          const existing = await fetchLicenceByRegistrationRef(transferredPet.referenceNo);
          if (existing) {
            const newOwner = getAllUsers().find((u) => u.id === transferredPet.ownerId);
            const amended = await amendOfficialLicence({
              licenceId: existing.licenceId,
              actor: user,
              reason: note || `Ownership transfer approved to ${transferredPet.ownerName}`,
              ownerUpdates: newOwner
                ? {
                    ownerId: newOwner.id,
                    fullName: `${newOwner.title}. ${newOwner.ownerName}`,
                    doorNo: newOwner.address.doorNo,
                    locality: newOwner.address.localityBuildingName,
                    streetName: newOwner.address.streetName,
                    zone: newOwner.address.zone,
                    wardNo: newOwner.address.wardNo,
                    pinCode: newOwner.address.pinCode,
                  }
                : {
                    ownerId: transferredPet.ownerId,
                    fullName: transferredPet.ownerName,
                    zone: transferredPet.zone,
                    wardNo: transferredPet.wardNo,
                  },
            });
            return {
              ok: true,
              message: `Ownership transfer approved and licence ${amended.licenceNumber} updated to v${amended.currentVersion}.`,
            };
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Licence amendment failed.';
          console.error('[Licence Transfer Amendment Error]', err);
          return { ok: false, error: `Transfer recorded, but licence PDF update failed: ${msg}` };
        }
      }
      return { ok: true, message: 'Ownership transfer approved.' };
    }
    return { ok: true, message: 'Ownership transfer request rejected.' };
  };

  if (verifyParams) {
    return (
      <VerifyLicenseView
        verifyToken={verifyParams.token}
        referenceNo={verifyParams.ref}
        sig={verifyParams.sig}
        onBackToPortal={() => {
          window.history.replaceState({}, '', window.location.pathname);
          setVerifyParams(null);
        }}
      />
    );
  }

  return (
    <>
      {user ? (
        <DashboardShell
          key={user.id}
          user={user}
          lang={lang}
          activeTab={activeTab}
          pets={pets}
          editingPet={editingPet}
          onTabChange={handleTabChange}
          onOpenSop={() => setSopOpen(true)}
          onLogout={handleLogout}
          onSubmitBatch={handleSubmitBatch}
          onStartEditPet={handleStartEditPet}
          onCancelEditPet={handleCancelEditPet}
          onResubmitPet={handleResubmitPet}
          onReviewPet={handleReviewPet}
          onRenewPet={handleRenewPet}
          onUpdateLifecycle={handleUpdateLifecycle}
          onRequestTransfer={handleRequestTransfer}
          onResolveTransfer={handleResolveTransfer}
        />
      ) : (
        <AuthViews
          view={authView}
          lang={lang}
          isLiveBackend={isLiveBackend}
          onLangChange={setLang}
          onNavigate={setAuthView}
          onOpenSop={() => setSopOpen(true)}
          onAuthenticated={handleAuthenticated}
        />
      )}

      <SopModal open={sopOpen} lang={lang} onClose={() => setSopOpen(false)} />
    </>
  );
}

export default App;
