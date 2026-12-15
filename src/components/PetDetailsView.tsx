import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRightLeft,
  Award,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FilePenLine,
  FileText,
  Maximize2,
  PawPrint,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
  XCircle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { ZONES } from '../data/tcmcData';
import { findPetOwnerByMobile, getAllUsers } from '../services/api';
import { phpFindRecipient } from '../services/phpApi';
import { LicenceCertificateModal } from './LicenceCertificateModal';
import type { AttachmentFile, PetApplication, PetLifecycleStatus, UserAccount } from '../types';
import { getTodayIso, isSafeAttachmentUrl, readAndOptimizeAttachment } from '../utils/fileUpload';
import { validateArvDateWithin365Days } from './PetRegisterForm';

interface PetDetailsViewProps {
  user: UserAccount;
  pets: PetApplication[];
  mode: 'owner' | 'reviewer';
  onAddNew?: () => void;
  onEditFlagged?: (pet: PetApplication) => void;
  onReview?: (
    petId: string,
    status: 'Approved' | 'Action Needed',
    note: string,
  ) => void | Promise<{ ok: boolean; message?: string; error?: string }>;
  onRenew?: (
    petId: string,
    payload: {
      arvDate: string;
      vetDoctorName: string;
      vetCouncilNumber: string;
      rabiesCert: AttachmentFile | null;
    },
  ) => void;
  onUpdateLifecycle?: (
    petId: string,
    lifecycleStatus: PetLifecycleStatus,
    lifecycleNote: string,
  ) => void | Promise<{ ok: boolean; message?: string; error?: string }>;
  onRequestTransfer?: (
    petId: string,
    toOwnerMobile: string,
    reason: string,
    nocDocument: AttachmentFile | null,
  ) =>
    | { ok: true }
    | { ok: false; error: string }
    | Promise<{ ok: true } | { ok: false; error: string }>;
  onResolveTransfer?: (
    petId: string,
    decision: 'approve' | 'reject',
    note?: string,
  ) => void | Promise<{ ok: boolean; message?: string; error?: string }>;
}

export function PetDetailsView({
  user,
  pets,
  mode,
  onAddNew,
  onEditFlagged,
  onReview,
  onRenew,
  onUpdateLifecycle,
  onRequestTransfer,
  onResolveTransfer,
}: PetDetailsViewProps) {
  const [selectedLicense, setSelectedLicense] = useState<PetApplication | null>(null);
  const [inspectingPet, setInspectingPet] = useState<PetApplication | null>(null);
  const [viewingDoc, setViewingDoc] = useState<{ label: string; file: AttachmentFile } | null>(null);
  const [docZoom, setDocZoom] = useState<number>(1);
  const [renewingPet, setRenewingPet] = useState<PetApplication | null>(null);
  const [lifecyclePet, setLifecyclePet] = useState<PetApplication | null>(null);
  const [transferringPet, setTransferringPet] = useState<PetApplication | null>(null);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [busyPetId, setBusyPetId] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [zoneFilter, setZoneFilter] = useState<string>('ALL');
  const [reviewerQueueTab, setReviewerQueueTab] = useState<'pending' | 'completed'>('pending');

  // Transfer Ownership form state
  const [transferMobile, setTransferMobile] = useState('');
  const [transferReason, setTransferReason] = useState('Adoption');
  const [transferNoc, setTransferNoc] = useState<AttachmentFile | null>(null);
  const [transferDeclared, setTransferDeclared] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);
  const [verifiedRecipient, setVerifiedRecipient] = useState<{
    title: string;
    ownerName: string;
    address: { zone: string; wardNo: string };
  } | null>(null);

  useEffect(() => {
    let active = true;
    if (transferMobile.length !== 10 || transferMobile === user.mobileNumber) {
      setVerifiedRecipient(null);
      return;
    }
    void (async () => {
      const remote = await phpFindRecipient(transferMobile);
      if (!active) return;
      if (remote.mode === 'php') {
        if (remote.ok && remote.data.found && remote.data.recipient) {
          setVerifiedRecipient({
            title: remote.data.recipient.title,
            ownerName: remote.data.recipient.ownerName,
            address: {
              zone: remote.data.recipient.zone,
              wardNo: remote.data.recipient.wardNo,
            },
          });
        } else {
          setVerifiedRecipient(null);
        }
        return;
      }
      const local = findPetOwnerByMobile(transferMobile);
      setVerifiedRecipient(local);
    })();
    return () => {
      active = false;
    };
  }, [transferMobile, user.mobileNumber]);

  // Renewal form state
  const [renewArvDate, setRenewArvDate] = useState('');
  const [renewVetName, setRenewVetName] = useState('');
  const [renewVetCouncil, setRenewVetCouncil] = useState('');
  const [renewCert, setRenewCert] = useState<AttachmentFile | null>(null);
  const [renewError, setRenewError] = useState<string | null>(null);

  // Lifecycle form state
  const [nextLifecycle, setNextLifecycle] = useState<PetLifecycleStatus>('Active');
  const [lifecycleNote, setLifecycleNote] = useState('');
  const [confirmDeceased, setConfirmDeceased] = useState(false);
  const [lifecycleError, setLifecycleError] = useState<string | null>(null);
  const [savingLifecycle, setSavingLifecycle] = useState(false);

  const openRenewModal = (pet: PetApplication) => {
    setRenewingPet(pet);
    setRenewArvDate('');
    setRenewVetName(pet.vetDoctorName);
    setRenewVetCouncil(pet.vetCouncilNumber);
    setRenewCert(null);
    setRenewError(null);
  };

  const openLifecycleModal = (pet: PetApplication) => {
    setLifecyclePet(pet);
    setNextLifecycle(pet.lifecycleStatus ?? 'Active');
    setLifecycleNote(pet.lifecycleNote ?? '');
    setConfirmDeceased(false);
    setLifecycleError(null);
  };

  const handleRenewFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const res = await readAndOptimizeAttachment(file);
    if (!res.ok) {
      e.target.value = '';
      setRenewError(res.error);
      return;
    }
    setRenewCert(res.attachment);
    setRenewError(null);
  };

  const handleRenewSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!renewingPet || !onRenew) return;
    const err = validateArvDateWithin365Days(renewArvDate);
    if (err) {
      setRenewError(err);
      return;
    }
    if (!renewCert) {
      setRenewError('Please upload the updated Rabies Vaccination Certificate.');
      return;
    }
    onRenew(renewingPet.id, {
      arvDate: renewArvDate,
      vetDoctorName: renewVetName,
      vetCouncilNumber: renewVetCouncil,
      rabiesCert: renewCert,
    });
    setRenewingPet(null);
  };

  const handleLifecycleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!lifecyclePet || !onUpdateLifecycle || savingLifecycle) return;
    setLifecycleError(null);
    if (nextLifecycle === 'Deceased') {
      if (!lifecycleNote.trim()) {
        setLifecycleError('Please enter the date or brief remark when reporting a pet as Deceased.');
        return;
      }
      if (!confirmDeceased) {
        setLifecycleError('Please confirm that marking this pet Deceased permanently closes its license.');
        return;
      }
    }
    setSavingLifecycle(true);
    try {
      const res = await onUpdateLifecycle(lifecyclePet.id, nextLifecycle, lifecycleNote);
      if (res && !res.ok) {
        setLifecycleError(res.error || 'Could not update pet status.');
        return;
      }
      setActionFeedback({
        type: 'success',
        text: res?.message || `Updated "${lifecyclePet.petName}" status to ${nextLifecycle}.`,
      });
      setLifecyclePet(null);
    } finally {
      setSavingLifecycle(false);
    }
  };

  const openTransferModal = (pet: PetApplication) => {
    setTransferringPet(pet);
    setTransferMobile('');
    setTransferReason('Adoption');
    setTransferNoc(null);
    setTransferDeclared(false);
    setTransferError(null);
  };

  const handleTransferNocFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const res = await readAndOptimizeAttachment(file);
    if (!res.ok) {
      e.target.value = '';
      setTransferError(res.error);
      return;
    }
    setTransferNoc(res.attachment);
    setTransferError(null);
  };

  const handleTransferSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!transferringPet || !onRequestTransfer) return;
    setTransferError(null);
    if (transferMobile.length !== 10) {
      setTransferError('Please enter the new owner’s 10-digit registered mobile number.');
      return;
    }
    if (!transferDeclared) {
      setTransferError('Please confirm the ownership relinquishment declaration.');
      return;
    }
    const res = await onRequestTransfer(transferringPet.id, transferMobile, transferReason, transferNoc);
    if (!res.ok) {
      setTransferError(res.error);
      return;
    }
    setTransferringPet(null);
  };

  const handleReviewAction = async (
    petId: string,
    status: 'Approved' | 'Action Needed',
    note: string,
  ) => {
    if (!onReview || busyPetId) return;
    setBusyPetId(petId);
    setActionFeedback(null);
    try {
      const res = await onReview(petId, status, note);
      if (res && !res.ok) {
        setActionFeedback({ type: 'error', text: res.error || 'Action failed.' });
      } else {
        setReviewNotes((prev) => ({ ...prev, [petId]: '' }));
        setActionFeedback({
          type: 'success',
          text: res?.message || `Application marked as ${status}.`,
        });
      }
    } finally {
      setBusyPetId(null);
    }
  };

  const handleResolveTransferAction = async (
    petId: string,
    decision: 'approve' | 'reject',
    note?: string,
  ) => {
    if (!onResolveTransfer || busyPetId) return;
    setBusyPetId(petId);
    setActionFeedback(null);
    try {
      const res = await onResolveTransfer(petId, decision, note);
      if (res && !res.ok) {
        setActionFeedback({ type: 'error', text: res.error || 'Transfer action failed.' });
      } else {
        setReviewNotes((prev) => ({ ...prev, [petId]: '' }));
        setActionFeedback({
          type: 'success',
          text: res?.message || 'Ownership transfer processed.',
        });
      }
    } finally {
      setBusyPetId(null);
    }
  };

  const approvedCount = pets.filter((p) => p.status === 'Approved').length;
  const pendingCount = pets.filter((p) => p.status === 'Pending Verification').length;
  const actionCount = pets.filter((p) => p.status === 'Action Needed').length;

  const isPendingQueueItem = (p: PetApplication) =>
    p.lifecycleStatus !== 'Deceased' &&
    (p.status === 'Pending Verification' ||
      p.status === 'Action Needed' ||
      Boolean(p.pendingTransfer));

  const pendingQueueCount = pets.filter(isPendingQueueItem).length;
  const completedQueueCount = pets.length - pendingQueueCount;

  const filteredPets = pets.filter((p) => {
    if (mode === 'reviewer') {
      if (reviewerQueueTab === 'pending' && !isPendingQueueItem(p)) return false;
      if (reviewerQueueTab === 'completed' && isPendingQueueItem(p)) return false;
    }
    if (zoneFilter !== 'ALL' && p.zone !== zoneFilter) return false;
    if (statusFilter === 'Lost' && p.lifecycleStatus !== 'Lost') return false;
    if (statusFilter === 'Deceased' && p.lifecycleStatus !== 'Deceased') return false;
    if (statusFilter === 'Transfer Pending' && !p.pendingTransfer) return false;
    if (
      statusFilter !== 'ALL' &&
      statusFilter !== 'Lost' &&
      statusFilter !== 'Deceased' &&
      statusFilter !== 'Transfer Pending' &&
      p.status !== statusFilter
    ) {
      return false;
    }
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      const hay = `${p.petName} ${p.referenceNo} ${p.ownerName} ${p.ownerMobile} ${p.breed} ${p.microchipNumber}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return (
    <div className="form-stack">
      <div className="page-header">
        <div>
          <h1>
            {mode === 'reviewer' ? 'Municipal Review Queue' : 'Pet Details & Status'}
            <span className="tamil-sub">
              {mode === 'reviewer' ? ' / விண்ணப்ப ஆய்வு' : ' / செல்லப்பிராணி விவரங்கள்'}
            </span>
          </h1>
          <p>
            {mode === 'reviewer'
              ? user.role === 'Official'
                ? `Assigned to Zone ${user.address.zone} — showing Zone ${user.address.zone} applications only. Verify veterinary records and approve pet licenses.`
                : `Signed in as ${user.role}. Verify veterinary records and approve pet licenses across all 5 zones.`
              : 'Track your submitted Tiruchirappalli pet registration applications and download approved digital licenses.'}
          </p>
        </div>

        {mode === 'owner' && onAddNew && (
          <button type="button" className="btn btn-primary" onClick={onAddNew}>
            <Plus size={16} /> Register New Pet{' '}
            <span className="tamil-sub" style={{ color: 'inherit', opacity: 0.9 }}>
              / புதிய செல்லப்பிராணி பதிவு
            </span>
          </button>
        )}
      </div>

      {/* KPI Strip */}
      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">Total Applications</div>
          <div className="stat-value">{pets.length}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Approved Licenses</div>
          <div className="stat-value" style={{ color: 'var(--success-700)' }}>
            {approvedCount}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Pending Review</div>
          <div className="stat-value" style={{ color: 'var(--warning-700)' }}>
            {pendingCount}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Action Needed</div>
          <div className="stat-value" style={{ color: 'var(--danger-700)' }}>
            {actionCount}
          </div>
        </div>
      </div>

      {/* Reviewer Queue Tabs: Pending vs Completed */}
      {mode === 'reviewer' && (
        <div
          role="tablist"
          aria-label="Review queue filter"
          style={{
            display: 'inline-flex',
            gap: 8,
            padding: 6,
            borderRadius: 'var(--radius-md)',
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            alignSelf: 'flex-start',
            flexWrap: 'wrap',
          }}
        >
          <button
            type="button"
            role="tab"
            aria-selected={reviewerQueueTab === 'pending'}
            className={`btn btn-sm ${reviewerQueueTab === 'pending' ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => {
              setReviewerQueueTab('pending');
              setStatusFilter('ALL');
            }}
          >
            <Clock size={15} /> Pending Queue ({pendingQueueCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={reviewerQueueTab === 'completed'}
            className={`btn btn-sm ${reviewerQueueTab === 'completed' ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => {
              setReviewerQueueTab('completed');
              setStatusFilter('ALL');
            }}
          >
            <CheckCircle2 size={15} /> Completed ({completedQueueCount})
          </button>
        </div>
      )}

      {/* Search & Filter Bar */}
      {pets.length > 0 && (
        <div
          className="card"
          style={{
            padding: '14px 16px',
            display: 'flex',
            flexWrap: 'wrap',
            gap: 10,
            alignItems: 'center',
          }}
        >
          <div className="input-wrap" style={{ flex: '1 1 220px' }}>
            <span className="input-icon">
              <Search size={15} />
            </span>
            <input
              type="search"
              className="input input--with-icon"
              placeholder="Search pet, owner, ref no., microchip..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Search applications"
            />
          </div>

          <select
            className="select"
            style={{ width: 'auto', minWidth: 165 }}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by status"
          >
            <option value="ALL">All Statuses</option>
            <option value="Pending Verification">Pending Verification</option>
            <option value="Approved">Approved</option>
            <option value="Action Needed">Action Needed</option>
            <option value="Transfer Pending">Transfer Pending</option>
            <option value="Lost">Marked Lost</option>
            <option value="Deceased">Deceased</option>
          </select>

          {user.role === 'Admin' && (
            <select
              className="select"
              style={{ width: 'auto', minWidth: 165 }}
              value={zoneFilter}
              onChange={(e) => setZoneFilter(e.target.value)}
              aria-label="Filter by zone"
            >
              <option value="ALL">All Zones (1–5)</option>
              {ZONES.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.label}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      {/* Applications List */}
      {actionFeedback && (
        <div
          className={`alert ${actionFeedback.type === 'success' ? 'alert-success' : 'alert-error'}`}
          role={actionFeedback.type === 'error' ? 'alert' : 'status'}
          style={{ justifyContent: 'space-between', alignItems: 'center' }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {actionFeedback.type === 'success' ? (
              <CheckCircle2 size={17} style={{ flexShrink: 0 }} />
            ) : (
              <AlertCircle size={17} style={{ flexShrink: 0 }} />
            )}
            <span>{actionFeedback.text}</span>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setActionFeedback(null)}
            aria-label="Dismiss notification"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {filteredPets.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: '42px 24px' }}>
          <div className="section-icon" style={{ margin: '0 auto 12px', width: 48, height: 48 }}>
            <PawPrint size={24} />
          </div>
          <h3 style={{ fontSize: 18 }}>
            {pets.length === 0 ? 'No pet applications yet' : 'No matching applications'}
          </h3>
          <p style={{ color: 'var(--ink-500)', margin: '6px auto 18px', maxWidth: '40ch' }}>
            {pets.length === 0
              ? 'Submit your first pet registration to receive an official Tiruchirappalli City Municipal Corporation license number.'
              : 'Try adjusting your search query or status/zone filter.'}
          </p>
          {pets.length === 0 && mode === 'owner' && onAddNew && (
            <button type="button" className="btn btn-primary" onClick={onAddNew}>
              <Plus size={16} /> Register Your Pet
            </button>
          )}
        </div>
      ) : (
        <div className="form-stack">
          {filteredPets.map((pet) => (
            <article key={pet.id} className="card">
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'flex-start',
                  justifyContent: 'space-between',
                  gap: 12,
                  paddingBottom: 14,
                  borderBottom: '1px solid var(--border)',
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <h3 style={{ fontSize: 18 }}>{pet.petName}</h3>
                    <StatusBadge status={pet.status} />
                    {pet.lifecycleStatus && pet.lifecycleStatus !== 'Active' && (
                      <span className="badge badge-rejected">
                        <AlertTriangle size={12} /> {pet.lifecycleStatus}
                      </span>
                    )}
                    {pet.pendingTransfer && (
                      <span className="badge badge-pending">
                        <ArrowRightLeft size={12} /> Transfer Pending
                      </span>
                    )}
                  </div>
                  <p style={{ fontSize: 13, color: 'var(--ink-500)', marginTop: 4 }}>
                    Ref: <strong>{pet.referenceNo}</strong> · {pet.species} ({pet.breed}) ·{' '}
                    {pet.sex}, {pet.ageYears}y {pet.ageMonths}m · Valid Until:{' '}
                    <strong>{pet.validUntil}</strong>
                  </p>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setInspectingPet(pet)}
                  >
                    <Eye size={15} /> Inspect Full Details &amp; Docs
                  </button>
                  {pet.status === 'Approved' && (
                    <button
                      type="button"
                      className="btn btn-accent btn-sm"
                      onClick={() => setSelectedLicense(pet)}
                    >
                      <Award size={15} /> View Digital License
                    </button>
                  )}
                  {mode === 'owner' &&
                    pet.status === 'Action Needed' &&
                    pet.lifecycleStatus !== 'Deceased' &&
                    onEditFlagged && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => onEditFlagged(pet)}
                      >
                        <FilePenLine size={14} /> Edit &amp; Resubmit Application
                      </button>
                    )}
                  {mode === 'owner' &&
                    pet.status === 'Approved' &&
                    pet.lifecycleStatus === 'Active' &&
                    !pet.pendingTransfer &&
                    isWithinRenewalWindow(pet.validUntil) &&
                    onRenew && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => openRenewModal(pet)}
                      >
                        <RefreshCw size={14} /> Renew License
                      </button>
                    )}
                  {mode === 'owner' &&
                    pet.status === 'Approved' &&
                    pet.lifecycleStatus === 'Active' &&
                    !pet.pendingTransfer &&
                    onRequestTransfer && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => openTransferModal(pet)}
                      >
                        <ArrowRightLeft size={14} /> Transfer Ownership
                      </button>
                    )}
                  {onUpdateLifecycle && pet.lifecycleStatus !== 'Deceased' && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => openLifecycleModal(pet)}
                    >
                      <AlertTriangle size={14} /> Update Status
                    </button>
                  )}
                </div>
              </div>

              {mode === 'owner' && <ApplicationProgressBar pet={pet} />}

              <div className="form-grid form-grid--3" style={{ marginTop: 14, fontSize: 13.5 }}>
                <div>
                  <span style={{ color: 'var(--ink-500)', display: 'block', fontSize: 12 }}>
                    Owner & Zone
                  </span>
                  <strong>{pet.ownerName}</strong>
                  <div style={{ color: 'var(--ink-700)', fontSize: 12.5 }}>
                    Zone {pet.zone}, Ward {pet.wardNo} · {pet.ownerMobile}
                  </div>
                </div>

                <div>
                  <span style={{ color: 'var(--ink-500)', display: 'block', fontSize: 12 }}>
                    Vaccination & Health
                  </span>
                  <strong>ARV: {pet.isArvAdministered}</strong>
                  <div style={{ color: 'var(--ink-700)', fontSize: 12.5 }}>
                    {pet.arvDate ? `ARV Date: ${pet.arvDate}` : 'No ARV date'} · Sterilized:{' '}
                    {pet.isSterilized}
                  </div>
                </div>

                <div>
                  <span style={{ color: 'var(--ink-500)', display: 'block', fontSize: 12 }}>
                    Veterinary Consultant
                  </span>
                  <strong>{pet.vetDoctorName}</strong>
                  <div style={{ color: 'var(--ink-700)', fontSize: 12.5 }}>
                    Reg: {pet.vetCouncilNumber} · {pet.vetDoctorMobile}
                  </div>
                </div>
              </div>

              {pet.addressProofType && (
                <div
                  style={{
                    marginTop: 12,
                    paddingTop: 10,
                    borderTop: '1px dashed var(--border)',
                    fontSize: 13,
                    color: 'var(--ink-700)',
                  }}
                >
                  <strong style={{ color: 'var(--ink-900)' }}>Address Proof:</strong>{' '}
                  {pet.addressProofType}
                  {pet.addressProofNumber ? ` — No. ${pet.addressProofNumber}` : ''}
                </div>
              )}

              {pet.pendingTransfer && (
                <div className="alert alert-warning" style={{ marginTop: 14, flexDirection: 'column' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <ArrowRightLeft size={16} />
                    <strong>
                      Ownership Transfer Requested → {pet.pendingTransfer.toOwnerName} (
                      {pet.pendingTransfer.toOwnerMobile}, Zone {pet.pendingTransfer.toZone} · Ward{' '}
                      {pet.pendingTransfer.toWardNo})
                    </strong>
                  </div>
                  <div style={{ fontSize: 13 }}>
                    Reason: <strong>{pet.pendingTransfer.reason}</strong> · Requested on{' '}
                    {pet.pendingTransfer.requestedAt.slice(0, 10)}
                    {pet.pendingTransfer.nocDocument &&
                      isSafeAttachmentUrl(pet.pendingTransfer.nocDocument.dataUrl) && (
                      <>
                        {' '}
                        ·{' '}
                        <a
                          href={
                            pet.pendingTransfer.nocDocument.dataUrl.startsWith('/api/attachments/')
                              ? `${pet.pendingTransfer.nocDocument.dataUrl}?download=1`
                              : pet.pendingTransfer.nocDocument.dataUrl
                          }
                          download={pet.pendingTransfer.nocDocument.name}
                          style={{ fontWeight: 600, textDecoration: 'underline' }}
                        >
                          Download NOC ({pet.pendingTransfer.nocDocument.name})
                        </a>
                      </>
                    )}
                  </div>
                  {mode === 'reviewer' && onResolveTransfer && (
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={busyPetId === pet.id}
                        onClick={() =>
                          void handleResolveTransferAction(pet.id, 'approve', reviewNotes[pet.id])
                        }
                      >
                        <CheckCircle2 size={15} />{' '}
                        {busyPetId === pet.id ? 'Processing...' : 'Approve Transfer'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger-outline btn-sm"
                        disabled={busyPetId === pet.id}
                        onClick={() =>
                          void handleResolveTransferAction(pet.id, 'reject', reviewNotes[pet.id])
                        }
                      >
                        <XCircle size={15} /> Reject Transfer
                      </button>
                    </div>
                  )}
                </div>
              )}

              {pet.reviewNote && (
                <div className="alert alert-info" style={{ marginTop: 14 }}>
                  <ShieldCheck size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>
                    <strong>Officer Note:</strong> {pet.reviewNote}
                  </span>
                </div>
              )}

              {mode === 'reviewer' && onReview && pet.lifecycleStatus === 'Deceased' && (
                <div className="alert alert-error" style={{ marginTop: 14 }}>
                  <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>
                    <strong>Record Closed (Deceased):</strong> This pet has been marked Deceased
                    {pet.lifecycleNote ? ` (${pet.lifecycleNote})` : ''}. No new license or transfer
                    can be approved.
                  </span>
                </div>
              )}

              {mode === 'reviewer' && onReview && pet.lifecycleStatus !== 'Deceased' && (
                <div
                  style={{
                    marginTop: 16,
                    paddingTop: 14,
                    borderTop: '1px solid var(--border)',
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: 10,
                    alignItems: 'center',
                  }}
                >
                  <input
                    type="text"
                    className="input"
                    style={{ flex: '1 1 220px' }}
                    placeholder="Add verification note (optional)..."
                    value={reviewNotes[pet.id] ?? ''}
                    onChange={(e) =>
                      setReviewNotes((prev) => ({ ...prev, [pet.id]: e.target.value }))
                    }
                  />
                  {pet.status !== 'Approved' && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={busyPetId === pet.id}
                      onClick={() =>
                        void handleReviewAction(
                          pet.id,
                          'Approved',
                          reviewNotes[pet.id]?.trim() ||
                            'Verified and approved by Tiruchirappalli Corporation Health Officer.',
                        )
                      }
                    >
                      <CheckCircle2 size={15} />{' '}
                      {busyPetId === pet.id ? 'Approving & Issuing License...' : 'Approve License'}
                    </button>
                  )}
                  {pet.status !== 'Action Needed' && (
                    <button
                      type="button"
                      className="btn btn-danger-outline btn-sm"
                      disabled={busyPetId === pet.id}
                      onClick={() =>
                        void handleReviewAction(
                          pet.id,
                          'Action Needed',
                          reviewNotes[pet.id]?.trim() || 'Please re-verify vaccination certificate.',
                        )
                      }
                    >
                      <XCircle size={15} /> Flag Action Needed
                    </button>
                  )}
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      {/* Full Application & Uploaded Documents Inspection Modal */}
      {inspectingPet && (() => {
        const citizen =
          inspectingPet.ownerDetails ??
          getAllUsers().find((u) => u.id === inspectingPet.ownerId) ??
          null;
        return (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="inspect-pet-title"
          onClick={() => setInspectingPet(null)}
        >
          <div
            className="modal-card"
            style={{ maxWidth: 740 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 16,
              }}
            >
              <div>
                <h2 id="inspect-pet-title" style={{ fontSize: 19 }}>
                  Full Application: {inspectingPet.petName}
                </h2>
                <p style={{ fontSize: 12.5, color: 'var(--ink-500)' }}>
                  Ref: {inspectingPet.referenceNo} · Submitted:{' '}
                  {inspectingPet.submittedAt.slice(0, 10)}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setInspectingPet(null)}
                aria-label="Close inspection modal"
              >
                <X size={16} />
              </button>
            </div>

            <div className="form-stack" style={{ fontSize: 13.5 }}>
              <div className="form-grid form-grid--3">
                <div>
                  <span className="field-hint">Pet Name</span>
                  <div><strong>{inspectingPet.petName}</strong></div>
                </div>
                <div>
                  <span className="field-hint">Species &amp; Breed</span>
                  <div><strong>{inspectingPet.species} · {inspectingPet.breed}</strong></div>
                </div>
                <div>
                  <span className="field-hint">Colour &amp; Mark</span>
                  <div><strong>{inspectingPet.colour} · {inspectingPet.identificationMark || 'None'}</strong></div>
                </div>
                <div>
                  <span className="field-hint">Sex &amp; Age</span>
                  <div><strong>{inspectingPet.sex} · {inspectingPet.ageYears}y {inspectingPet.ageMonths}m</strong></div>
                </div>
                <div>
                  <span className="field-hint">Sterilized / Street Adopted</span>
                  <div><strong>Sterilized: {inspectingPet.isSterilized} · Adopted: {inspectingPet.isAdoptedFromStreet}</strong></div>
                </div>
                <div>
                  <span className="field-hint">Previous License No.</span>
                  <div><strong>{inspectingPet.previousLicenseNo || 'None'}</strong></div>
                </div>
                <div>
                  <span className="field-hint">15-Digit RFID Microchip</span>
                  <div>
                    <strong>
                      {inspectingPet.isMicrochipped === 'Yes' && inspectingPet.microchipNumber
                        ? inspectingPet.microchipNumber
                        : 'Not microchipped'}
                    </strong>
                  </div>
                </div>
                <div>
                  <span className="field-hint">License Valid Until</span>
                  <div>
                    <strong>
                      {inspectingPet.validUntil}
                      {inspectingPet.renewalCount > 0 ? ` (Renewed ×${inspectingPet.renewalCount})` : ''}
                    </strong>
                  </div>
                </div>
                <div>
                  <span className="field-hint">Pet Lifecycle Status</span>
                  <div>
                    <strong>
                      {inspectingPet.lifecycleStatus}
                      {inspectingPet.lifecycleNote ? ` — ${inspectingPet.lifecycleNote}` : ''}
                    </strong>
                  </div>
                </div>
                <div>
                  <span className="field-hint">ARV Administered &amp; Date</span>
                  <div><strong>{inspectingPet.isArvAdministered}{inspectingPet.arvDate ? ` (${inspectingPet.arvDate})` : ''}</strong></div>
                </div>
                <div>
                  <span className="field-hint">Last De-Worming Date</span>
                  <div><strong>{inspectingPet.lastDewormingDate || 'Not recorded'}</strong></div>
                </div>
                <div>
                  <span className="field-hint">Other Vaccination</span>
                  <div><strong>{inspectingPet.otherVaccination || 'None'}</strong></div>
                </div>
                <div>
                  <span className="field-hint">Owner &amp; Mobile</span>
                  <div><strong>{inspectingPet.ownerName} ({inspectingPet.ownerMobile})</strong></div>
                </div>
                <div>
                  <span className="field-hint">Zone &amp; Ward</span>
                  <div><strong>Zone {inspectingPet.zone} · Ward {inspectingPet.wardNo}</strong></div>
                </div>
                <div>
                  <span className="field-hint">Address Proof</span>
                  <div><strong>{inspectingPet.addressProofType || 'N/A'} {inspectingPet.addressProofNumber ? `(${inspectingPet.addressProofNumber})` : ''}</strong></div>
                </div>
                <div>
                  <span className="field-hint">Veterinary Doctor</span>
                  <div><strong>{inspectingPet.vetDoctorName} ({inspectingPet.vetDoctorMobile})</strong></div>
                </div>
                <div>
                  <span className="field-hint">TNVC / IVC Reg. No.</span>
                  <div><strong>{inspectingPet.vetCouncilNumber}</strong></div>
                </div>
                <div>
                  <span className="field-hint">Govt. Dispensary</span>
                  <div><strong>{inspectingPet.govtDispensaryName || 'Private / N/A'}</strong></div>
                </div>
              </div>

              {/* Citizen / Owner Profile & Registered Address */}
              <div style={{ paddingTop: 12, borderTop: '1px solid var(--border)' }}>
                <strong style={{ display: 'block', marginBottom: 10 }}>
                  Citizen / Owner Profile &amp; Registered Address
                </strong>
                <div className="form-grid form-grid--3">
                  <div>
                    <span className="field-hint">Full Name</span>
                    <div>
                      <strong>
                        {citizen ? `${citizen.title}. ${citizen.ownerName}` : inspectingPet.ownerName}
                      </strong>
                    </div>
                  </div>
                  <div>
                    <span className="field-hint">Mobile Number</span>
                    <div><strong>{citizen?.mobileNumber ?? inspectingPet.ownerMobile}</strong></div>
                  </div>
                  <div>
                    <span className="field-hint">Email Address</span>
                    <div><strong>{citizen?.email ?? 'Not available'}</strong></div>
                  </div>
                  <div>
                    <span className="field-hint">Door No &amp; Locality</span>
                    <div>
                      <strong>
                        {citizen
                          ? `${citizen.address.doorNo}, ${citizen.address.localityBuildingName}`
                          : 'Not available'}
                      </strong>
                    </div>
                  </div>
                  <div>
                    <span className="field-hint">Street Name</span>
                    <div><strong>{citizen?.address.streetName ?? 'Not available'}</strong></div>
                  </div>
                  <div>
                    <span className="field-hint">Zone, Ward &amp; PIN Code</span>
                    <div>
                      <strong>
                        Zone {citizen?.address.zone ?? inspectingPet.zone} · Ward{' '}
                        {citizen?.address.wardNo ?? inspectingPet.wardNo}
                        {citizen?.address.pinCode ? ` — ${citizen.address.pinCode}` : ''}
                      </strong>
                    </div>
                  </div>
                </div>
              </div>

              {inspectingPet.transferHistory && inspectingPet.transferHistory.length > 0 && (
                <div style={{ paddingTop: 12, borderTop: '1px solid var(--border)' }}>
                  <strong style={{ display: 'block', marginBottom: 8 }}>
                    Ownership Transfer History (Chain of Custody)
                  </strong>
                  <div className="table-scroll">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>From Owner</th>
                          <th>To Owner</th>
                          <th>Reason</th>
                          <th>Approved By</th>
                        </tr>
                      </thead>
                      <tbody>
                        {inspectingPet.transferHistory.map((h, idx) => (
                          <tr key={idx}>
                            <td>{h.transferredAt.slice(0, 10)}</td>
                            <td>
                              {h.fromOwnerName} ({h.fromOwnerMobile})
                            </td>
                            <td>
                              <strong>
                                {h.toOwnerName} ({h.toOwnerMobile})
                              </strong>
                            </td>
                            <td>{h.reason}</td>
                            <td>{h.approvedBy}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div style={{ paddingTop: 12, borderTop: '1px solid var(--border)' }}>
                <strong style={{ display: 'block', marginBottom: 10 }}>
                  Uploaded Documents
                </strong>
                <div className="upload-grid">
                  {(
                    [
                      { label: '1. Pet Owner Photo', file: inspectingPet.attachments.ownerPhoto },
                      { label: '2. Address Proof', file: inspectingPet.attachments.addressProof },
                      { label: '3. Pet Photo', file: inspectingPet.attachments.petPhoto },
                      { label: '4. Rabies Certificate', file: inspectingPet.attachments.rabiesCert },
                      {
                        label: '5. Sterilization / ABC Certificate',
                        file: inspectingPet.attachments.sterilizationCert,
                      },
                    ] as Array<{ label: string; file: AttachmentFile | null }>
                  ).map(({ label, file }) => (
                    <div
                      key={label}
                      style={{
                        border: '1px solid var(--border)',
                        borderRadius: 'var(--radius-md)',
                        padding: 12,
                        background: 'var(--canvas)',
                      }}
                    >
                      <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}>{label}</div>
                      {file && isSafeAttachmentUrl(file.dataUrl) ? (
                        file.type.startsWith('image/') ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                            <button
                              type="button"
                              onClick={() => {
                                setViewingDoc({ label, file });
                                setDocZoom(1);
                              }}
                              style={{
                                padding: 0,
                                border: '1px solid var(--border)',
                                borderRadius: 8,
                                background: '#f5f7f8',
                                cursor: 'zoom-in',
                                overflow: 'hidden',
                                display: 'block',
                                width: '100%',
                              }}
                              aria-label={`View full size ${label}`}
                            >
                              <img
                                src={file.dataUrl}
                                alt={label}
                                style={{
                                  width: '100%',
                                  height: 180,
                                  objectFit: 'contain',
                                  display: 'block',
                                }}
                              />
                            </button>
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => {
                                  setViewingDoc({ label, file });
                                  setDocZoom(1);
                                }}
                              >
                                <Maximize2 size={13} /> View Full Photo
                              </button>
                              <a
                                href={
                                  file.dataUrl.startsWith('/api/attachments/')
                                    ? `${file.dataUrl}?download=1`
                                    : file.dataUrl
                                }
                                download={file.name}
                                className="btn btn-ghost btn-sm"
                              >
                                <Download size={13} /> Download
                              </a>
                            </div>
                          </div>
                        ) : (
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => {
                                setViewingDoc({ label, file });
                                setDocZoom(1);
                              }}
                            >
                              <Maximize2 size={13} /> Preview PDF
                            </button>
                            <a
                              href={
                                file.dataUrl.startsWith('/api/attachments/')
                                  ? `${file.dataUrl}?download=1`
                                  : file.dataUrl
                              }
                              download={file.name}
                              className="btn btn-ghost btn-sm"
                            >
                              <FileText size={14} /> Download {file.name}
                            </a>
                          </div>
                        )
                      ) : (
                        <span style={{ fontSize: 12.5, color: 'var(--ink-500)' }}>
                          Not uploaded
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 18 }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setInspectingPet(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
        );
      })()}

      {/* Annual Renewal Modal */}
      {renewingPet && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="renew-title"
          onClick={() => setRenewingPet(null)}
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 14,
              }}
            >
              <h2 id="renew-title" style={{ fontSize: 18 }}>
                {renewingPet.status === 'Action Needed'
                  ? `Resubmit Application — ${renewingPet.petName}`
                  : `Renew Annual License — ${renewingPet.petName}`}
              </h2>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setRenewingPet(null)}
                aria-label="Close renewal modal"
              >
                <X size={16} />
              </button>
            </div>

            {renewError && (
              <div className="alert alert-error" style={{ marginBottom: 14 }}>
                <AlertCircle size={18} />
                <span>{renewError}</span>
              </div>
            )}

            <form className="form-stack" onSubmit={handleRenewSubmit}>
              <div className="field">
                <label htmlFor="renew-arv-date">
                  Updated ARV Administered Date <span className="tamil-sub">(Within 365 days)</span> *
                </label>
                <input
                  id="renew-arv-date"
                  type="date"
                  max={getTodayIso()}
                  className="input"
                  value={renewArvDate}
                  onChange={(e) => setRenewArvDate(e.target.value)}
                  required
                />
              </div>

              <div className="form-grid form-grid--2">
                <div className="field">
                  <label htmlFor="renew-vet-name">Veterinary Doctor Name</label>
                  <input
                    id="renew-vet-name"
                    type="text"
                    className="input"
                    value={renewVetName}
                    onChange={(e) => setRenewVetName(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="renew-vet-council">TNVC / IVC Reg. No.</label>
                  <input
                    id="renew-vet-council"
                    type="text"
                    className="input"
                    value={renewVetCouncil}
                    onChange={(e) => setRenewVetCouncil(e.target.value)}
                  />
                </div>
              </div>

              <div className="field">
                <label htmlFor="renew-cert">Updated Rabies Vaccination Certificate *</label>
                <input
                  id="renew-cert"
                  type="file"
                  accept="image/*,.pdf"
                  onChange={handleRenewFile}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setRenewingPet(null)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  <RefreshCw size={15} />{' '}
                  {renewingPet.status === 'Action Needed'
                    ? 'Submit Corrected Application'
                    : 'Submit Renewal for Verification'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Pet Lifecycle Status Modal (Lost / Deceased / Transferred) */}
      {lifecyclePet && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="lifecycle-title"
          onClick={() => setLifecyclePet(null)}
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 14,
              }}
            >
              <h2 id="lifecycle-title" style={{ fontSize: 18 }}>
                Update Pet Status — {lifecyclePet.petName}
              </h2>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setLifecyclePet(null)}
                aria-label="Close lifecycle modal"
              >
                <X size={16} />
              </button>
            </div>

            {lifecycleError && (
              <div className="alert alert-error" role="alert" style={{ marginBottom: 14 }}>
                <AlertCircle size={18} style={{ flexShrink: 0 }} />
                <span>{lifecycleError}</span>
              </div>
            )}

            <form className="form-stack" onSubmit={handleLifecycleSubmit}>
              <div className="field">
                <label htmlFor="lifecycle-select">
                  Pet Status <span className="tamil-sub">(செல்லப்பிராணி நிலை)</span>
                </label>
                <select
                  id="lifecycle-select"
                  className="select"
                  value={nextLifecycle}
                  onChange={(e) => {
                    setNextLifecycle(e.target.value as PetLifecycleStatus);
                    setLifecycleError(null);
                  }}
                >
                  <option value="Active">Active (செயலில் உள்ளது)</option>
                  <option value="Lost">Lost / Missing (காணாமல் போனது)</option>
                  <option value="Deceased">Deceased — Permanent Closure (இறந்தது)</option>
                </select>
              </div>

              {nextLifecycle === 'Lost' && (
                <div className="alert alert-warning">
                  <AlertTriangle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>
                    Marking a pet <strong>Lost</strong> cancels any pending ownership transfer and
                    suspends renewals until the pet is recovered and marked Active again.
                  </span>
                </div>
              )}

              {nextLifecycle === 'Deceased' && (
                <div className="alert alert-error">
                  <AlertCircle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>
                    <strong>Permanent Action:</strong> Marking a pet <strong>Deceased</strong>{' '}
                    permanently closes this registration, cancels any pending transfer, and revokes
                    the active municipal license. It cannot be undone.
                  </span>
                </div>
              )}

              <div className="field">
                <label htmlFor="lifecycle-note">
                  Details / Remarks {nextLifecycle === 'Deceased' ? '*' : '(Optional)'}
                </label>
                <input
                  id="lifecycle-note"
                  type="text"
                  className="input"
                  placeholder={
                    nextLifecycle === 'Deceased'
                      ? 'e.g. Date of passing and brief remark (required)'
                      : 'e.g. Date or last seen locality'
                  }
                  value={lifecycleNote}
                  onChange={(e) => setLifecycleNote(e.target.value)}
                  required={nextLifecycle === 'Deceased'}
                />
              </div>

              {nextLifecycle === 'Deceased' && (
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 8,
                    fontSize: 13,
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={confirmDeceased}
                    onChange={(e) => setConfirmDeceased(e.target.checked)}
                    style={{ width: 16, height: 16, marginTop: 2 }}
                  />
                  <span>
                    I confirm this pet is deceased and understand this record will be permanently
                    closed.
                  </span>
                </label>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={savingLifecycle}
                  onClick={() => setLifecyclePet(null)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={savingLifecycle}>
                  {savingLifecycle ? 'Saving...' : 'Save Status'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Structured Ownership Transfer Modal */}
      {transferringPet && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="transfer-title"
          onClick={() => setTransferringPet(null)}
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 14,
              }}
            >
              <div>
                <h2 id="transfer-title" style={{ fontSize: 18 }}>
                  Transfer Pet Ownership — {transferringPet.petName}
                </h2>
                <p style={{ fontSize: 12.5, color: 'var(--ink-500)' }}>
                  Requires a registered Pet Owner recipient &amp; Veterinary Officer / Admin approval.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setTransferringPet(null)}
                aria-label="Close transfer modal"
              >
                <X size={16} />
              </button>
            </div>

            {transferError && (
              <div className="alert alert-error" style={{ marginBottom: 14 }}>
                <AlertCircle size={18} />
                <span>{transferError}</span>
              </div>
            )}

            <form className="form-stack" onSubmit={handleTransferSubmit}>
              <div className="field">
                <label htmlFor="transfer-mobile">
                  New Owner Registered Mobile Number{' '}
                  <span className="tamil-sub">(புதிய உரிமையாளர் கைபேசி எண்)</span> *
                </label>
                <input
                  id="transfer-mobile"
                  type="tel"
                  inputMode="numeric"
                  className="input"
                  placeholder="10-digit mobile of registered Pet Owner"
                  value={transferMobile}
                  onChange={(e) =>
                    setTransferMobile(e.target.value.replace(/\D/g, '').slice(0, 10))
                  }
                  required
                />
                {transferMobile.length === 10 && verifiedRecipient && (
                  <span className="field-success">
                    <CheckCircle2 size={14} /> Verified Recipient: {verifiedRecipient.title}.{' '}
                    {verifiedRecipient.ownerName} (Zone {verifiedRecipient.address.zone} · Ward{' '}
                    {verifiedRecipient.address.wardNo})
                  </span>
                )}
                {transferMobile.length === 10 &&
                  !verifiedRecipient &&
                  transferMobile !== user.mobileNumber && (
                    <span className="field-error">
                      <AlertCircle size={14} /> No registered Pet Owner found for this mobile
                      number.
                    </span>
                  )}
              </div>

              <div className="field">
                <label htmlFor="transfer-reason">
                  Reason for Transfer <span className="tamil-sub">(உரிமை மாற்ற காரணம்)</span> *
                </label>
                <select
                  id="transfer-reason"
                  className="select"
                  value={transferReason}
                  onChange={(e) => setTransferReason(e.target.value)}
                >
                  <option value="Adoption">Adoption / Rehoming</option>
                  <option value="Relocation">Owner Relocation</option>
                  <option value="Family Transfer">Transfer within Family</option>
                  <option value="Other">Other</option>
                </select>
              </div>

              <div className="field">
                <label htmlFor="transfer-noc">
                  Transfer Consent / NOC Letter (Optional){' '}
                  <span className="tamil-sub">(சம்மதக் கடிதம்)</span>
                </label>
                <input
                  id="transfer-noc"
                  type="file"
                  accept="image/*,.pdf"
                  onChange={handleTransferNocFile}
                />
              </div>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 10,
                  cursor: 'pointer',
                  fontSize: 13.5,
                }}
              >
                <input
                  type="checkbox"
                  checked={transferDeclared}
                  onChange={(e) => setTransferDeclared(e.target.checked)}
                  style={{ width: 17, height: 17, marginTop: 2, accentColor: 'var(--ink-900)' }}
                />
                <span>
                  I confirm that I am permanently relinquishing ownership of{' '}
                  <strong>{transferringPet.petName}</strong> ({transferringPet.referenceNo}) to the
                  verified recipient above upon Municipal Officer approval.
                </span>
              </label>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setTransferringPet(null)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  <ArrowRightLeft size={15} /> Submit Transfer Request
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Full-Resolution Uploaded Document / Photo Lightbox */}
      {viewingDoc && (
        <div
          className="modal-backdrop"
          style={{ zIndex: 1100 }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="doc-lightbox-title"
          onClick={() => setViewingDoc(null)}
        >
          <div
            className="modal-card"
            style={{
              maxWidth: '94vw',
              width: 960,
              maxHeight: '92vh',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              <div>
                <h2 id="doc-lightbox-title" style={{ fontSize: 17 }}>
                  {viewingDoc.label}
                </h2>
                <p style={{ fontSize: 12, color: 'var(--ink-500)', marginTop: 2 }}>
                  {viewingDoc.file.name}
                </p>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                {viewingDoc.file.type.startsWith('image/') && (
                  <>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setDocZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                      aria-label="Zoom out"
                    >
                      <ZoomOut size={14} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setDocZoom(1)}
                    >
                      {Math.round(docZoom * 100)}%
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setDocZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                      aria-label="Zoom in"
                    >
                      <ZoomIn size={14} />
                    </button>
                  </>
                )}
                <a
                  href={viewingDoc.file.dataUrl}
                  download={viewingDoc.file.name}
                  className="btn btn-secondary btn-sm"
                >
                  <Download size={14} /> Download
                </a>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => setViewingDoc(null)}
                  aria-label="Close document preview"
                >
                  <X size={15} /> Close
                </button>
              </div>
            </div>

            <div
              style={{
                flex: 1,
                overflow: 'auto',
                background: '#111827',
                borderRadius: 10,
                padding: 16,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                minHeight: 360,
                maxHeight: '76vh',
              }}
            >
              {isSafeAttachmentUrl(viewingDoc.file.dataUrl) ? (
                viewingDoc.file.type.startsWith('image/') ? (
                <img
                  src={viewingDoc.file.dataUrl}
                  alt={viewingDoc.label}
                  style={{
                    maxWidth: docZoom === 1 ? '100%' : 'none',
                    maxHeight: docZoom === 1 ? '72vh' : 'none',
                    width: docZoom === 1 ? 'auto' : `${Math.round(docZoom * 100)}%`,
                    objectFit: 'contain',
                    borderRadius: 6,
                    background: '#ffffff',
                  }}
                />
              ) : (
                <iframe
                  title={viewingDoc.label}
                  src={viewingDoc.file.dataUrl}
                  style={{
                    width: '100%',
                    height: '72vh',
                    border: 'none',
                    borderRadius: 6,
                    background: '#ffffff',
                  }}
                />
              )
              ) : (
                <p style={{ color: '#f8fafc', fontSize: 13 }}>
                  Blocked preview: attachment URL failed security validation.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Official Municipal Pet Licence Modal */}
      {selectedLicense && (
        <LicenceCertificateModal
          pet={selectedLicense}
          user={user}
          onClose={() => setSelectedLicense(null)}
        />
      )}
    </div>
  );
}

function isWithinRenewalWindow(validUntil: string): boolean {
  if (!validUntil) return false;
  const exp = new Date(`${validUntil.slice(0, 10)}T23:59:59`);
  if (Number.isNaN(exp.getTime())) return false;
  const diffDays = (exp.getTime() - Date.now()) / (1000 * 60 * 60 * 24);
  return diffDays <= 10;
}

function ApplicationProgressBar({ pet }: { pet: PetApplication }) {
  const isDeceased = pet.lifecycleStatus === 'Deceased';
  const isLost = pet.lifecycleStatus === 'Lost';
  const isApproved = pet.status === 'Approved';
  const isActionNeeded = pet.status === 'Action Needed';
  const hasTransfer = Boolean(pet.pendingTransfer);

  const progressPct = isDeceased ? 100 : isApproved ? 100 : isActionNeeded ? 65 : 50;
  const toneClass = isDeceased
    ? 'is-closed'
    : isLost || isActionNeeded
      ? 'is-action'
      : isApproved
        ? 'is-approved'
        : 'is-pending';

  const statusHeadline = isDeceased
    ? 'Record Closed — Pet Reported Deceased'
    : isLost
      ? 'Alert — Pet Reported Lost / Missing'
      : hasTransfer
        ? 'Approved — Ownership Transfer Pending Municipal Approval'
        : isApproved
          ? 'Approved — Official Digital License Ready'
          : isActionNeeded
            ? 'Action Needed — Please Review Officer Remarks'
            : 'Under Veterinary Officer Verification';

  const steps: Array<{
    label: string;
    sub: string;
    state: 'done' | 'active' | 'warning' | 'upcoming';
  }> = [
    {
      label: 'Application Submitted',
      sub: pet.submittedAt.slice(0, 10),
      state: 'done',
    },
    {
      label: 'Documents & ARV',
      sub: pet.isArvAdministered === 'Yes' ? 'ARV & Proofs Uploaded' : 'Records Attached',
      state: 'done',
    },
    {
      label: 'Veterinary Review',
      sub: isDeceased
        ? 'Record Closed'
        : isApproved
          ? 'Verified'
          : isActionNeeded
            ? 'Correction Required'
            : 'In Review Queue',
      state: isDeceased
        ? 'warning'
        : isApproved
          ? 'done'
          : isActionNeeded
            ? 'warning'
            : 'active',
    },
    {
      label: isDeceased ? 'License Closed' : isLost ? 'License Suspended' : 'License Issued',
      sub: isDeceased
        ? pet.lifecycleNote || 'Deceased'
        : isLost
          ? pet.lifecycleNote || 'Reported Lost'
          : isApproved
            ? `Valid until ${pet.validUntil}`
            : 'Pending Approval',
      state: isDeceased || isLost ? 'warning' : isApproved ? 'done' : 'upcoming',
    },
  ];

  return (
    <div className={`app-progress-box ${toneClass}`} aria-label="Application status progress">
      <div className="app-progress-header">
        <span className="app-progress-title">{statusHeadline}</span>
        <span className="app-progress-pct">{progressPct}%</span>
      </div>
      <div
        className="app-progress-track"
        role="progressbar"
        aria-valuenow={progressPct}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div className="app-progress-fill" style={{ width: `${progressPct}%` }} />
      </div>
      <div className="app-progress-steps">
        {steps.map((step, idx) => (
          <div key={step.label} className={`app-progress-step step--${step.state}`}>
            <span className="app-progress-dot" aria-hidden="true">
              {step.state === 'done' ? (
                <CheckCircle2 size={13} />
              ) : step.state === 'warning' ? (
                <AlertTriangle size={12} />
              ) : (
                idx + 1
              )}
            </span>
            <div className="app-progress-step-text">
              <strong>{step.label}</strong>
              <span>{step.sub}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function StatusBadge({ status }: { status: PetApplication['status'] }) {
  if (status === 'Approved') {
    return (
      <span className="badge badge-approved">
        <CheckCircle2 size={13} /> Approved
      </span>
    );
  }
  if (status === 'Action Needed') {
    return (
      <span className="badge badge-rejected">
        <XCircle size={13} /> Action Needed
      </span>
    );
  }
  return (
    <span className="badge badge-pending">
      <Clock size={13} /> Pending Verification
    </span>
  );
}
