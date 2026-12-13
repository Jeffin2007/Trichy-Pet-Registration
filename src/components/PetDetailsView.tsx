import { useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRightLeft,
  Award,
  CheckCircle2,
  Clock,
  Eye,
  FileText,
  PawPrint,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { ZONES } from '../data/tcmcData';
import { findPetOwnerByMobile, getAllUsers } from '../services/api';
import { LicenceCertificateModal } from './LicenceCertificateModal';
import type { AttachmentFile, PetApplication, PetLifecycleStatus, UserAccount } from '../types';
import { getTodayIso, readAndOptimizeAttachment } from '../utils/fileUpload';
import { validateArvDateWithin365Days } from './PetRegisterForm';

interface PetDetailsViewProps {
  user: UserAccount;
  pets: PetApplication[];
  mode: 'owner' | 'reviewer';
  onAddNew?: () => void;
  onReview?: (petId: string, status: 'Approved' | 'Action Needed', note: string) => void;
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
  ) => void;
  onRequestTransfer?: (
    petId: string,
    toOwnerMobile: string,
    reason: string,
    nocDocument: AttachmentFile | null,
  ) => { ok: true } | { ok: false; error: string };
  onResolveTransfer?: (petId: string, decision: 'approve' | 'reject', note?: string) => void;
}

export function PetDetailsView({
  user,
  pets,
  mode,
  onAddNew,
  onReview,
  onRenew,
  onUpdateLifecycle,
  onRequestTransfer,
  onResolveTransfer,
}: PetDetailsViewProps) {
  const [selectedLicense, setSelectedLicense] = useState<PetApplication | null>(null);
  const [inspectingPet, setInspectingPet] = useState<PetApplication | null>(null);
  const [renewingPet, setRenewingPet] = useState<PetApplication | null>(null);
  const [lifecyclePet, setLifecyclePet] = useState<PetApplication | null>(null);
  const [transferringPet, setTransferringPet] = useState<PetApplication | null>(null);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [zoneFilter, setZoneFilter] = useState<string>('ALL');

  // Transfer Ownership form state
  const [transferMobile, setTransferMobile] = useState('');
  const [transferReason, setTransferReason] = useState('Adoption');
  const [transferNoc, setTransferNoc] = useState<AttachmentFile | null>(null);
  const [transferDeclared, setTransferDeclared] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);

  const verifiedRecipient =
    transferMobile.length === 10 && transferMobile !== user.mobileNumber
      ? findPetOwnerByMobile(transferMobile)
      : null;

  // Renewal form state
  const [renewArvDate, setRenewArvDate] = useState('');
  const [renewVetName, setRenewVetName] = useState('');
  const [renewVetCouncil, setRenewVetCouncil] = useState('');
  const [renewCert, setRenewCert] = useState<AttachmentFile | null>(null);
  const [renewError, setRenewError] = useState<string | null>(null);

  // Lifecycle form state
  const [nextLifecycle, setNextLifecycle] = useState<PetLifecycleStatus>('Active');
  const [lifecycleNote, setLifecycleNote] = useState('');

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

  const handleLifecycleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!lifecyclePet || !onUpdateLifecycle) return;
    onUpdateLifecycle(lifecyclePet.id, nextLifecycle, lifecycleNote);
    setLifecyclePet(null);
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

  const handleTransferSubmit = (e: FormEvent) => {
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
    const res = onRequestTransfer(transferringPet.id, transferMobile, transferReason, transferNoc);
    if (!res.ok) {
      setTransferError(res.error);
      return;
    }
    setTransferringPet(null);
  };

  const approvedCount = pets.filter((p) => p.status === 'Approved').length;
  const pendingCount = pets.filter((p) => p.status === 'Pending Verification').length;
  const actionCount = pets.filter((p) => p.status === 'Action Needed').length;

  const filteredPets = pets.filter((p) => {
    if (zoneFilter !== 'ALL' && p.zone !== zoneFilter) return false;
    if (statusFilter === 'Lost' && p.lifecycleStatus !== 'Lost') return false;
    if (
      statusFilter !== 'ALL' &&
      statusFilter !== 'Lost' &&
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
              ? `Signed in as ${user.role}. Verify veterinary records and approve pet licenses.`
              : 'Track your submitted Tiruchirappalli pet registration applications and download approved digital licenses.'}
          </p>
        </div>

        {mode === 'owner' && onAddNew && (
          <button type="button" className="btn btn-primary" onClick={onAddNew}>
            <Plus size={16} /> Register New Pet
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
            <option value="Lost">Marked Lost</option>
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
                    (pet.status === 'Approved' || pet.status === 'Action Needed') &&
                    pet.lifecycleStatus !== 'Deceased' &&
                    onRenew && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => openRenewModal(pet)}
                      >
                        <RefreshCw size={14} />{' '}
                        {pet.status === 'Action Needed' ? 'Resubmit Renewal' : 'Renew License'}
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
                  {onUpdateLifecycle && (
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
                    {pet.pendingTransfer.nocDocument && (
                      <>
                        {' '}
                        ·{' '}
                        <a
                          href={pet.pendingTransfer.nocDocument.dataUrl}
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
                        onClick={() =>
                          onResolveTransfer(pet.id, 'approve', reviewNotes[pet.id])
                        }
                      >
                        <CheckCircle2 size={15} /> Approve Transfer
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger-outline btn-sm"
                        onClick={() =>
                          onResolveTransfer(pet.id, 'reject', reviewNotes[pet.id])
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

              {mode === 'reviewer' && onReview && (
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
                      onClick={() =>
                        onReview(
                          pet.id,
                          'Approved',
                          reviewNotes[pet.id]?.trim() ||
                            'Verified and approved by Tiruchirappalli Corporation Health Officer.',
                        )
                      }
                    >
                      <CheckCircle2 size={15} /> Approve License
                    </button>
                  )}
                  {pet.status !== 'Action Needed' && (
                    <button
                      type="button"
                      className="btn btn-danger-outline btn-sm"
                      onClick={() =>
                        onReview(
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
        const citizen = getAllUsers().find((u) => u.id === inspectingPet.ownerId) ?? null;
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
                      {file ? (
                        file.type.startsWith('image/') ? (
                          <a href={file.dataUrl} target="_blank" rel="noreferrer">
                            <img
                              src={file.dataUrl}
                              alt={label}
                              style={{
                                width: '100%',
                                maxHeight: 160,
                                objectFit: 'cover',
                                borderRadius: 8,
                                border: '1px solid var(--border)',
                              }}
                            />
                          </a>
                        ) : (
                          <a
                            href={file.dataUrl}
                            download={file.name}
                            className="btn btn-secondary btn-sm"
                          >
                            <FileText size={14} /> Download {file.name}
                          </a>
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
                Renew Annual License — {renewingPet.petName}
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
                  <RefreshCw size={15} /> Submit Renewal for Verification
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

            <form className="form-stack" onSubmit={handleLifecycleSubmit}>
              <div className="field">
                <label htmlFor="lifecycle-select">
                  Pet Status <span className="tamil-sub">(செல்லப்பிராணி நிலை)</span>
                </label>
                <select
                  id="lifecycle-select"
                  className="select"
                  value={nextLifecycle}
                  onChange={(e) => setNextLifecycle(e.target.value as PetLifecycleStatus)}
                >
                  <option value="Active">Active (செயலில் உள்ளது)</option>
                  <option value="Lost">Lost / Missing (காணாமல் போனது)</option>
                  <option value="Deceased">Deceased (இறந்தது)</option>
                </select>
              </div>

              <div className="field">
                <label htmlFor="lifecycle-note">Details / Remarks (Optional)</label>
                <input
                  id="lifecycle-note"
                  type="text"
                  className="input"
                  placeholder="e.g. Date or last seen locality"
                  value={lifecycleNote}
                  onChange={(e) => setLifecycleNote(e.target.value)}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setLifecyclePet(null)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Save Status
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

      {/* Official PAdES Digitally Signed Pet Licence Modal */}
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
