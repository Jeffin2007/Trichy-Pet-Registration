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
} from './services/licenceApi';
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
  const [authView, setAuthView] = useState<AuthView>('login');
  const [lang, setLang] = useState<Language>('en');
  const [sopOpen, setSopOpen] = useState(false);
  const getDefaultTab = (u: UserAccount | null): DashboardTab => {
    if (!u || u.role === 'Pet Owner') return 'register-pet';
    if (u.role === 'Official') return 'review-queue';
    return 'admin-overview';
  };

  const [activeTab, setActiveTab] = useState<DashboardTab>(() => getDefaultTab(getSession()));
  const [pets, setPets] = useState<PetApplication[]>(() => {
    const existing = getSession();
    return existing ? getPetApplications(existing) : [];
  });

  // Establish verified backend HttpOnly session cookie whenever a user is signed in
  useEffect(() => {
    if (user) {
      void loginBackendSession({
        mobileNumber: user.mobileNumber,
        pin: user.pin,
        role: user.role,
      });
    }
  }, [user]);

  // Keep pet list synced across browser tabs (e.g., Pet Owner in tab 1, Official in tab 2)
  useEffect(() => {
    if (!user) return;
    const syncPets = () => setPets(getPetApplications(user));
    window.addEventListener('storage', syncPets);
    window.addEventListener('focus', syncPets);
    return () => {
      window.removeEventListener('storage', syncPets);
      window.removeEventListener('focus', syncPets);
    };
  }, [user]);

  const handleAuthenticated = (loggedInUser: UserAccount) => {
    setUser(loggedInUser);
    setPets(getPetApplications(loggedInUser));
    setActiveTab(getDefaultTab(loggedInUser));
  };

  const handleLogout = () => {
    void logoutBackendSession();
    clearSession();
    setUser(null);
    setPets([]);
    setAuthView('login');
  };

  const handleSubmitBatch: Parameters<typeof DashboardShell>[0]['onSubmitBatch'] = (stagedPets) => {
    if (!user) return { ok: false, error: 'Not signed in.' };
    const res = submitPetApplications(user, stagedPets);
    if (!res.ok) return res;
    setPets(getPetApplications(user));
    setActiveTab('pet-details');
    return { ok: true };
  };

  const handleReviewPet = (
    petId: string,
    status: 'Approved' | 'Action Needed',
    note: string,
  ) => {
    if (!user) return;
    const allUpdated = reviewPetApplication(petId, status, note);
    setPets(getPetApplications(user));

    if (status === 'Approved' && (user.role === 'Official' || user.role === 'Admin')) {
      const approvedPet = allUpdated.find((p) => p.id === petId);
      if (approvedPet) {
        void (async () => {
          try {
            const existing = await fetchLicenceByRegistrationRef(approvedPet.referenceNo);
            if (existing) {
              await renewOfficialLicence({
                licenceId: existing.licenceId,
                actor: user,
                reason: note || 'Approved annual renewal',
                newExpiryDateIso: approvedPet.validUntil
                  ? `${approvedPet.validUntil}T23:59:59Z`
                  : undefined,
              });
            } else {
              await issueOfficialLicence({
                pet: approvedPet,
                actor: user,
                approvalNote: note,
              });
            }
          } catch (err) {
            console.error('[Licence Issuance Error]', err);
          }
        })();
      }
    }
  };

  const handleRenewPet = (
    petId: string,
    payload: {
      arvDate: string;
      vetDoctorName: string;
      vetCouncilNumber: string;
      rabiesCert: AttachmentFile | null;
    },
  ) => {
    if (!user) return;
    renewPetLicense(petId, payload);
    setPets(getPetApplications(user));
  };

  const handleUpdateLifecycle = (
    petId: string,
    lifecycleStatus: PetLifecycleStatus,
    lifecycleNote: string,
  ) => {
    if (!user) return;
    updatePetLifecycle(petId, lifecycleStatus, lifecycleNote);
    setPets(getPetApplications(user));
  };

  const handleRequestTransfer = (
    petId: string,
    toOwnerMobile: string,
    reason: string,
    nocDocument: AttachmentFile | null,
  ) => {
    if (!user) return { ok: false as const, error: 'Not signed in.' };
    const res = requestOwnershipTransfer(petId, user, toOwnerMobile, reason, nocDocument);
    if (res.ok) setPets(getPetApplications(user));
    return res;
  };

  const handleResolveTransfer = (
    petId: string,
    decision: 'approve' | 'reject',
    note?: string,
  ) => {
    if (!user) return;
    const allUpdated = resolveOwnershipTransfer(petId, user, decision, note);
    setPets(getPetApplications(user));

    if (decision === 'approve' && (user.role === 'Official' || user.role === 'Admin')) {
      const transferredPet = allUpdated.find((p) => p.id === petId);
      if (transferredPet) {
        void (async () => {
          try {
            const existing = await fetchLicenceByRegistrationRef(transferredPet.referenceNo);
            if (existing) {
              const newOwner = getAllUsers().find((u) => u.id === transferredPet.ownerId);
              await amendOfficialLicence({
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
            }
          } catch (err) {
            console.error('[Licence Transfer Amendment Error]', err);
          }
        })();
      }
    }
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
          user={user}
          lang={lang}
          activeTab={activeTab}
          pets={pets}
          onTabChange={setActiveTab}
          onOpenSop={() => setSopOpen(true)}
          onLogout={handleLogout}
          onSubmitBatch={handleSubmitBatch}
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
